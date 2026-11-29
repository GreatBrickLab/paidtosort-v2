// Photo size limits, read from the file's header before it is decoded: a very large photo can need more memory to decode
// than a phone has, so it is refused with a plain message instead of crashing the tab.

/** Photos above this many pixels are refused (a 48 MP phone photo is well under it). */
export const MAX_PIXELS = 100e6;
/** How much of a file is read for its header (size and color profile). */
export const HEAD_BYTES = 262144;

const tag = (b, i) => String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);
const be32 = (b, i) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];

function webpSize(b) {
  const le = (i, n) => { let v = 0; for (let k = n - 1; k >= 0; k--) v = v * 256 + b[i + k]; return v; };
  const chunk = tag(b, 12);
  if (chunk === 'VP8X' && b.length >= 30) return {w: le(24, 3) + 1, h: le(27, 3) + 1};
  if (chunk === 'VP8L' && b.length >= 25 && b[20] === 0x2f) return {w: 1 + (((b[22] & 0x3f) << 8) | b[21]), h: 1 + (((b[24] & 0x0f) << 10) | (b[23] << 2) | (b[22] >> 6))};
  if (chunk === 'VP8 ' && b.length >= 30 && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) return {w: le(26, 2) & 0x3fff, h: le(28, 2) & 0x3fff};
  return null;
}

/** Child boxes of an ISO media file (HEIC, AVIF) between start and end, as {type, body, end}; stops at a box cut short. */
function* boxes(b, start, end) {
  for (let i = start; i + 8 <= end;) {
    let size = be32(b, i); let head = 8;
    if (size === 1) { if (i + 16 > end || be32(b, i + 8) !== 0) return; size = be32(b, i + 12); head = 16; }
    if (size === 0) size = end - i;
    if (size < head || i + size > end) return;
    yield {type: tag(b, i + 4), body: i + head, end: i + size};
    i += size;
  }
}
/** The largest image extent ('ispe') in meta > iprp > ipco: the full picture, not a tile or the thumbnail. */
function heifSize(b) {
  const meta = [...boxes(b, 0, b.length)].find(x => x.type === 'meta'); if (!meta) return null;
  const iprp = [...boxes(b, meta.body + 4, meta.end)].find(x => x.type === 'iprp'); if (!iprp) return null;
  const ipco = [...boxes(b, iprp.body, iprp.end)].find(x => x.type === 'ipco'); if (!ipco) return null;
  let best = null;
  for (const x of boxes(b, ipco.body, ipco.end)) {
    if (x.type !== 'ispe' || x.body + 12 > x.end) continue;
    const s = {w: be32(b, x.body + 4), h: be32(b, x.body + 8)};
    if (!best || s.w * s.h > best.w * best.h) best = s;
  }
  return best;
}

/** Limits on the HEIC/AVIF walk past HEAD_BYTES: box headers read (16 bytes each), and the largest 'meta' box read whole. */
export const HEIF_SCAN = Object.freeze({maxBoxes: 64, maxMeta: 1048576});
export const isHeif = b => b.length >= 12 && tag(b, 4) === 'ftyp';
/**
 * The size of a HEIC/AVIF whose 'meta' box is not in the first HEAD_BYTES: walks the top-level box headers (skipping 'mdat'
 * without reading it) to 'meta' and reads only that box. read(start, end) → Promise<Uint8Array>. null past the limits.
 */
export async function heifSizeFrom(read, total) {
  for (let i = 0, n = 0; i + 8 <= total && n < HEIF_SCAN.maxBoxes; n++) {
    const b = await read(i, Math.min(total, i + 16));
    let size = be32(b, 0); let head = 8;
    if (size === 1) { if (b.length < 16 || be32(b, 8) !== 0) return null; size = be32(b, 12); head = 16; }
    if (size === 0) size = total - i;
    if (size < head || i + size > total) return null;
    if (tag(b, 4) === 'meta') return size > HEIF_SCAN.maxMeta ? null : heifSize(await read(i, i + size));
    i += size;
  }
  return null;
}
/** HEIC/AVIF whose size can't be read is refused before decoding: decoding it could need more memory than the phone has. */
export const UNKNOWN_SIZE = "This photo's size can't be read before opening it, so it wasn't opened. Use a JPEG, or take it with the camera here.";

/** {w, h} from a JPEG, PNG, WebP or HEIC/AVIF header, or null when the header doesn't say (other formats, or past HEAD_BYTES). */
export function imageSize(b) {
  const u16 = i => (b[i] << 8) | b[i + 1];
  const u32 = i => be32(b, i);
  if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return {w: u32(16), h: u32(20)};
  if (b.length >= 16 && tag(b, 0) === 'RIFF' && tag(b, 8) === 'WEBP') return webpSize(b);
  if (b.length >= 12 && tag(b, 4) === 'ftyp') return heifSize(b);
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  for (let i = 2; i + 9 < b.length;) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    // Start-of-frame markers carry the size; C4 (Huffman), C8 and CC (arithmetic coding) share the range but don't.
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return {w: u16(i + 7), h: u16(i + 5)};
    i += 2 + u16(i + 2);
  }
  return null;
}

/** The plain message for a photo over MAX_PIXELS, or null when it is fine. */
export function tooBigMessage(w, h) {
  if (w * h <= MAX_PIXELS) return null;
  return `This photo is too big (${Math.round((w * h) / 1e6)} megapixels). Use one under ${MAX_PIXELS / 1e6} megapixels, or take it with the camera here.`;
}
