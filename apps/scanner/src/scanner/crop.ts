// What a crop may be: a JPEG no bigger than CROP_MAX_PX on its long side (the browser makes them at 1024 px). Read from the
// file's own header, not its declared type, so a full-size photo can't be sent as a "crop". Nothing here decodes pixels.
export const CROP_MAX_PX = 1024;

const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

/** Width and height from a JPEG header, or null when the bytes aren't a JPEG with a frame header in the first 64 KB. */
export function jpegSize(b: Uint8Array): { w: number; h: number } | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  const end = Math.min(b.length, 64 * 1024);
  let i = 2;
  while (i + 3 < end) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    if (m === 0xd9 || m === 0xda) return null;
    if (SOF.has(m)) {
      if (i + 8 >= b.length) return null;
      const h = (b[i + 5] << 8) | b[i + 6]; const w = (b[i + 7] << 8) | b[i + 8];
      return w > 0 && h > 0 ? { w, h } : null;
    }
    i += 2 + ((b[i + 2] << 8) | b[i + 3]);
  }
  return null;
}

/** A minimal JPEG header (no image data) of the given size, with optional comment text. Test and local-dev crops use it. */
export function jpegHeader(w: number, h: number, comment = ''): Uint8Array<ArrayBuffer> {
  const text = new TextEncoder().encode(comment);
  const com = comment ? [0xff, 0xfe, (text.length + 2) >> 8, (text.length + 2) & 255, ...text] : [];
  return Uint8Array.from([0xff, 0xd8, ...com, 0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0, 0xff, 0xd9]);
}
