// Camera, frames and crops. Photos stay in memory only (Chris, Nov 23 5:36 PM: "Photos don't need to be stored"): a frame
// is a canvas, never a file or URL, and it is released when the box check ends. Nothing here writes to storage or the network.
import {CROP, FINDER, padBox} from './shared/finder.js';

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
export const release = c => { if (c) { c.width = 0; c.height = 0; } };

/** One frame from the running camera, as a canvas. */
export function grabFrame(video) {
  const c = canvas(video.videoWidth || 1280, video.videoHeight || 720);
  c.getContext('2d').drawImage(video, 0, 0, c.width, c.height); return c;
}
/** A picked file (desktop upload) as a canvas, at most 4096 px on its long side. */
export async function frameFromFile(file) {
  const bmp = await createImageBitmap(file, {imageOrientation: 'from-image'});
  const k = Math.min(1, 4096 / Math.max(bmp.width, bmp.height));
  const c = canvas(bmp.width * k, bmp.height * k); c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); bmp.close(); return c;
}
function pixels(src, longSide, area = {x: 0, y: 0, w: src.width, h: src.height}) {
  const k = Math.min(1, longSide / Math.max(area.w, area.h));
  const c = canvas(area.w * k, area.h * k); const g = c.getContext('2d', {willReadFrequently: true});
  g.drawImage(src, area.x, area.y, area.w, area.h, 0, 0, c.width, c.height);
  const img = g.getImageData(0, 0, c.width, c.height); release(c); return {img, k};
}

/** {dark, blurry} for the inline warning (Chris, Nov 23 2:23 PM: warn with quick tips, no auto-retake). */
export const checkQuality = frame => inWorker('quality', pixels(frame, 320).img);

/** Boxes {x, y, w, h, touching} in frame pixels, in reading order, found on a FINDER.longSide copy. */
export async function findParts(frame) {
  const {img, k} = pixels(frame, FINDER.longSide);
  const boxes = await inWorker('find', img);
  return boxes.map(b => ({x: b.x / k, y: b.y / k, w: b.w / k, h: b.h / k, touching: b.touching}));
}

async function jpeg(c) {
  for (const q of CROP.qualities) {
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', q));
    if (blob && blob.size <= CROP.maxBytes) return blob;
  }
  return null;
}
/**
 * One crop per box, 8% padding, at most 1024 px on the long side, JPEG at or under 300 KB. Returns [{blob, thumb, empty}]
 * in box order, held in memory only. The frame itself is not released here; the caller does that when the check ends.
 */
export async function cropBoxes(frame, boxes) {
  const out = [];
  for (const b of boxes) {
    const area = padBox({x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h)}, CROP.pad, frame.width, frame.height);
    let side = Math.min(CROP.longSide, Math.max(area.w, area.h)); let blob = null; let c = null;
    while (!blob && side >= 64) {
      const k = side / Math.max(area.w, area.h);
      release(c); c = canvas(area.w * k, area.h * k); c.getContext('2d').drawImage(frame, area.x, area.y, area.w, area.h, 0, 0, c.width, c.height);
      blob = await jpeg(c); side = Math.floor(side * CROP.shrink);
    }
    const empty = await inWorker('empty', pixels(c, 256).img);
    const tk = Math.min(1, 160 / Math.max(c.width, c.height));
    const thumb = canvas(c.width * tk, c.height * tk); thumb.getContext('2d').drawImage(c, 0, 0, thumb.width, thumb.height);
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
