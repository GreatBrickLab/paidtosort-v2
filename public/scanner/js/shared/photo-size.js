// Photo size limits, read from the file's header before it is decoded: a very large photo can need more memory to decode
// than a phone has, so it is refused with a plain message instead of crashing the tab.

/** Photos above this many pixels are refused (a 48 MP phone photo is well under it). */
export const MAX_PIXELS = 100e6;
/** How much of a file is read for its header (size and color profile). */
export const HEAD_BYTES = 262144;

/** {w, h} from a JPEG or PNG header, or null when the header doesn't say (other formats, or a JPEG frame past HEAD_BYTES). */
export function imageSize(b) {
  const u16 = i => (b[i] << 8) | b[i + 1];
  const u32 = i => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
  if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return {w: u32(16), h: u32(20)};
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
