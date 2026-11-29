// Camera, frames and crops. Photos stay in memory only (Chris, Nov 23 5:36 PM: "Photos don't need to be stored"): a frame
// is a canvas, never a file or URL, and it is released when the box check ends. Nothing here writes to storage or the network.
// Crops must look like the real photo (Chris, Nov 29): they are cut 1:1 from the decoded original, in its own color space
// (Display P3 stays P3), never from the display or finder copies, and a box at or under CROP.longSide is never resized.
import {CROP, FINDER, padBox} from './shared/finder.js';
import {HEAD_BYTES, imageSize, tooBigMessage, isHeif, heifSizeFrom, UNKNOWN_SIZE} from './shared/photo-size.js';

let worker = null; let nextId = 1; const waiting = new Map();
const WORKER_TIMEOUT_MS = 20000;

function finder() {
  if (!worker) {
    worker = new Worker(new URL('./finder-worker.js', import.meta.url), {type: 'module'});
    worker.onmessage = e => { const w = waiting.get(e.data.id); if (w) { waiting.delete(e.data.id); w(e.data); } };
    worker.onerror = () => { for (const w of waiting.values()) w({error: 'The part finder stopped.'}); waiting.clear(); worker = null; };
  }
  return worker;
}
/** Runs one job ('find', 'quality', 'empty') on the finder thread. */
function inWorker(job, img) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    const t = setTimeout(() => { waiting.delete(id); reject(new Error('The part finder took too long.')); }, WORKER_TIMEOUT_MS);
    waiting.set(id, r => { clearTimeout(t); if (r.error) reject(new Error(r.error)); else resolve(r.result); });
    finder().postMessage({id, job, img});
  });
}

/** The back camera (ideal 1920x1080), then any camera. Returns {stream, track, torch} or {error: 'blocked' | 'missing' | 'unsupported'}. */
export async function startCamera(video, media = globalThis.navigator?.mediaDevices) {
  if (!media?.getUserMedia) return {error: 'unsupported'};
  let stream = null;
  try { stream = await media.getUserMedia({video: {facingMode: {ideal: 'environment'}, width: {ideal: 1920}, height: {ideal: 1080}}, audio: false}); }
  catch (e) {
    if (e?.name === 'NotAllowedError') return {error: 'blocked'};
    try { stream = await media.getUserMedia({video: true, audio: false}); } catch (e2) { return {error: e2?.name === 'NotAllowedError' ? 'blocked' : 'missing'}; }
  }
  video.srcObject = stream; video.muted = true; video.playsInline = true;
  try { await video.play(); } catch { /* autoplay rules: frames still arrive */ }
  const track = stream.getVideoTracks()[0];
  const caps = track?.getCapabilities ? track.getCapabilities() : {};
  return {stream, track, torch: Boolean(caps.torch)};
}
export function stopCamera(cam, video) { cam?.stream?.getTracks().forEach(t => t.stop()); if (video) video.srcObject = null; }
export async function setTorch(cam, on) { try { await cam.track.applyConstraints({advanced: [{torch: on}]}); return true; } catch { return false; } }
/** Tap-to-focus where the camera supports it (x, y from 0 to 1); elsewhere the camera keeps its own focus. */
export async function focusAt(cam, x, y) {
  try { await cam.track.applyConstraints({advanced: [{focusMode: 'single-shot', pointsOfInterest: [{x, y}]}]}); return true; } catch { return false; }
}

const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
/** A problem with the photo itself; its message is plain enough to show as is. */
export class PhotoError extends Error {}
/** A canvas's 2d context; browsers return null when they are out of canvas memory. */
function ctx2d(c, opts) {
  const g = c.getContext('2d', opts);
  if (!g) throw new PhotoError('This device ran out of memory for the photo. Close other tabs or apps and try again.');
  return g;
}
/** frame canvas → {image, colorSpace, scale}: the full-size decoded original a crop is cut from, and original px per frame px. */
const originals = new WeakMap();
export const release = c => {
  if (!c) return;
  const o = originals.get(c); if (o && o.image !== c) o.image.close?.(); originals.delete(c);
  c.width = 0; c.height = 0;
};
const originalOf = frame => originals.get(frame) ?? {image: frame, colorSpace: 'srgb', scale: 1};

/** 'display-p3' when the file carries a Display P3 ICC profile (most iPhone photos), else 'srgb'. */
export async function colorSpaceOf(file) { return colorSpaceIn(await headOf(file)); }
const headOf = async file => new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer());
function colorSpaceIn(head) {
  // ICC profile names may be UTF-16, so zero bytes are ignored.
  const text = new TextDecoder('latin1').decode(head.filter(v => v !== 0));
  return text.includes('ICC_PROFILE') && text.includes('Display P3') ? 'display-p3' : 'srgb';
}

/** One frame from the running camera, as a canvas. */
export function grabFrame(video) {
  const c = canvas(video.videoWidth || 1280, video.videoHeight || 720);
  ctx2d(c).drawImage(video, 0, 0, c.width, c.height); return c;
}
/**
 * A picked file as a canvas for the screen and the finder, at most 4096 px on its long side; crops come from the original.
 * Photos over MAX_PIXELS are refused with a PhotoError, from the header before decoding when it says, else after.
 */
export async function frameFromFile(file) {
  const head = await headOf(file);
  let size = imageSize(head);
  if (!size && isHeif(head)) {
    size = await heifSizeFrom(async (a, b) => new Uint8Array(await file.slice(a, b).arrayBuffer()), file.size);
    if (!size) throw new PhotoError(UNKNOWN_SIZE);
  }
  if (size && tooBigMessage(size.w, size.h)) throw new PhotoError(tooBigMessage(size.w, size.h));
  const bmp = await createImageBitmap(file, {imageOrientation: 'from-image'});
  let c = null; let kept = false;
  try {
    if (tooBigMessage(bmp.width, bmp.height)) throw new PhotoError(tooBigMessage(bmp.width, bmp.height));
    const k = Math.min(1, 4096 / Math.max(bmp.width, bmp.height));
    c = canvas(bmp.width * k, bmp.height * k); ctx2d(c).drawImage(bmp, 0, 0, c.width, c.height);
    originals.set(c, {image: bmp, colorSpace: colorSpaceIn(head), scale: bmp.width / c.width});
    kept = true;
    return c;
  } finally {
    if (!kept) { bmp.close(); release(c); }
  }
}
function pixels(src, longSide, area = {x: 0, y: 0, w: src.width, h: src.height}) {
  const k = Math.min(1, longSide / Math.max(area.w, area.h));
  const c = canvas(area.w * k, area.h * k); const g = ctx2d(c, {willReadFrequently: true});
  g.drawImage(src, area.x, area.y, area.w, area.h, 0, 0, c.width, c.height);
  const img = g.getImageData(0, 0, c.width, c.height); release(c); return {img, k};
}

/** {dark, blurry} for the inline warning (Chris, Nov 23 2:23 PM: warn with quick tips, no auto-retake). */
export const checkQuality = frame => inWorker('quality', pixels(frame, 320).img);

/**
 * Found on a FINDER.longSide copy, in frame pixels: {boxes: [{x, y, w, h, split}] in reading order, cutOff: how many parts the
 * photo edge cuts off}. `split` means the finder proposes two parts in that box; nothing is split.
 */
export async function findParts(frame) {
  const {img, k} = pixels(frame, FINDER.longSide);
  const {boxes, clipped} = await inWorker('find', img);
  return {boxes: boxes.map(b => ({x: b.x / k, y: b.y / k, w: b.w / k, h: b.h / k, split: b.split})), cutOff: clipped.filter(c => c.cutOffPart).length};
}

/** A box (frame px) as the padded rectangle in original pixels. */
export function cropArea(frame, b) {
  const {image, scale} = originalOf(frame);
  const r = v => Math.round(v * scale);
  return padBox({x: r(b.x), y: r(b.y), w: r(b.w), h: r(b.h)}, CROP.pad, image.width, image.height);
}
/** The crop before encoding: 1:1 from the original when its long side is at most `side`, in the original's color space. */
export function cropCanvas(frame, area, side = CROP.longSide) {
  const {image, colorSpace} = originalOf(frame);
  const k = Math.min(1, side / Math.max(area.w, area.h));
  const c = canvas(area.w * k, area.h * k);
  // A browser without that color space gives (or, if it rejects the name, falls back to) an sRGB context, so the crop is
  // converted, as close as it allows.
  let g; try { g = ctx2d(c, {colorSpace}); } catch (e) { if (e instanceof PhotoError) throw e; g = ctx2d(c); }
  if (k === 1) g.imageSmoothingEnabled = false; else g.imageSmoothingQuality = 'high';
  g.drawImage(image, area.x, area.y, area.w, area.h, 0, 0, c.width, c.height);
  return c;
}

async function jpeg(c) {
  for (const q of CROP.qualities) {
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', q));
    if (blob && blob.size <= CROP.maxBytes) return blob;
  }
  return null;
}
/**
 * One crop per box, 8% padding, from the original photo: 1:1 up to 1024 px on the long side (larger boxes are scaled down to
 * 1024), JPEG from quality 0.95 down only as far as the 300 KB cap needs. Only if even the lowest quality is over the cap is
 * the crop made smaller. Returns [{blob, thumb, empty}] in box order, held in memory only. The frame is not released here;
 * the caller does that when the check ends.
 */
export async function cropBoxes(frame, boxes) {
  const out = [];
  for (const b of boxes) {
    const area = cropArea(frame, b);
    let side = Math.min(CROP.longSide, Math.max(area.w, area.h)); let blob = null; let c = null;
    while (!blob && side >= 64) {
      release(c); c = cropCanvas(frame, area, side);
      blob = await jpeg(c); side = Math.floor(side * CROP.shrink);
    }
    const empty = await inWorker('empty', pixels(c, 256).img);
    const tk = Math.min(1, 320 / Math.max(c.width, c.height));
    const thumb = canvas(c.width * tk, c.height * tk); ctx2d(thumb).drawImage(c, 0, 0, thumb.width, thumb.height);
    release(c);
    out.push({blob, thumb, empty});
  }
  return out;
}

export const labelReaderAvailable = () => 'BarcodeDetector' in globalThis;
/** Reads a Code 128 drawer label from the running camera with the browser's own barcode reader (Chris, Nov 23 2:42 PM). */
export async function readLabel(video, {timeoutMs = 15000, Detector = globalThis.BarcodeDetector, wait = ms => new Promise(r => setTimeout(r, ms)), now = Date.now} = {}) {
  if (!Detector) return {error: 'unsupported'};
  let det; try { det = new Detector({formats: ['code_128']}); } catch { return {error: 'unsupported'}; }
  for (const until = now() + timeoutMs; now() < until;) {
    try { const found = await det.detect(video); if (found[0]?.rawValue) return {code: found[0].rawValue}; } catch { /* keep trying */ }
    await wait(250);
  }
  return {error: 'timeout'};
}
