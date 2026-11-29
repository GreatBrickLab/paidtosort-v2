import {describe, it, expect} from 'vitest';
import {imageSize, tooBigMessage, MAX_PIXELS, HEAD_BYTES, HEIF_SCAN, heifSizeFrom, isHeif} from '../../../../../public/scanner/js/shared/photo-size.js';

const be16 = n => [n >> 8, n & 255];
const segment = (marker, body) => [0xff, marker, ...be16(body.length + 2), ...body];
const jpeg = (...segs) => Uint8Array.from([0xff, 0xd8, ...segs.flat(), 0xff, 0xd9]);
const sof = (marker, w, h) => segment(marker, [8, ...be16(h), ...be16(w), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
const png = (w, h) => {
  const b = new Uint8Array(33); b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const v = new DataView(b.buffer); v.setUint32(8, 13); b.set([73, 72, 68, 82], 12); v.setUint32(16, w); v.setUint32(20, h); return b;
};

const ascii = t => [...t].map(c => c.charCodeAt(0));
const le = (n, bytes) => Array.from({length: bytes}, (_, k) => Math.floor(n / 256 ** k) & 255);
const webp = (chunk, body) => Uint8Array.from([...ascii('RIFF'), ...le(4 + 8 + body.length, 4), ...ascii('WEBP'), ...ascii(chunk), ...le(body.length, 4), ...body]);
const vp8 = (w, h) => webp('VP8 ', [0x50, 0x0a, 0x00, 0x9d, 0x01, 0x2a, ...le(w, 2), ...le(h, 2), ...Array(10).fill(0)]);
const vp8l = (w, h) => { const bits = (w - 1) | ((h - 1) << 14); return webp('VP8L', [0x2f, ...le(bits >>> 0, 4), 0, 0, 0]); };
const vp8x = (w, h) => webp('VP8X', [0x10, 0, 0, 0, ...le(w - 1, 3), ...le(h - 1, 3)]);
const box = (type, ...body) => { const b = body.flat(); return [...be16(0), ...be16(8 + b.length), ...ascii(type), ...b]; };
const full = (type, ...body) => box(type, [0, 0, 0, 0], ...body);
const be32 = n => [...be16(Math.floor(n / 65536)), ...be16(n & 0xffff)];
const ispe = (w, h) => full('ispe', be32(w), be32(h));
const heic = (...sizes) => Uint8Array.from([...box('ftyp', ascii('heic'), [0, 0, 0, 0], ascii('mif1heic')),
  ...full('meta', full('hdlr', Array(20).fill(0)), box('iprp', box('ipco', box('colr', ascii('nclx'), Array(7).fill(0)), ...sizes.map(([w, h]) => ispe(w, h))))),
  ...box('mdat', Array(64).fill(9))]);

describe('photo size from the header', () => {
  it('reads a JPEG frame size past APP segments and tables, for baseline and progressive frames', () => {
    const app1 = segment(0xe1, Array(3000).fill(7)); const dqt = segment(0xdb, Array(65).fill(1)); const dht = segment(0xc4, Array(30).fill(2));
    expect(imageSize(jpeg(app1, dqt, dht, sof(0xc0, 4032, 3024)))).toEqual({w: 4032, h: 3024});
    expect(imageSize(jpeg(app1, sof(0xc2, 12000, 9000)))).toEqual({w: 12000, h: 9000});
  });
  it('reads a PNG size, including one over 65535 px wide', () => {
    expect(imageSize(png(800, 600))).toEqual({w: 800, h: 600});
    expect(imageSize(png(70000, 2000))).toEqual({w: 70000, h: 2000});
  });
  it('reads a WebP size from all three kinds of WebP (lossy, lossless, extended)', () => {
    expect(imageSize(vp8(4000, 3000))).toEqual({w: 4000, h: 3000});
    expect(imageSize(vp8l(16383, 12001))).toEqual({w: 16383, h: 12001});
    expect(imageSize(vp8x(16384, 16384))).toEqual({w: 16384, h: 16384});
    expect(tooBigMessage(imageSize(vp8x(12000, 9000)).w, imageSize(vp8x(12000, 9000)).h)).toMatch(/^This photo is too big \(108 megapixels\)/);
  });
  it('reads a HEIC size from the largest image extent: the full grid picture, not its tiles or thumbnail', () => {
    expect(imageSize(heic([512, 512], [12000, 9000], [320, 240]))).toEqual({w: 12000, h: 9000});
    expect(imageSize(heic([4032, 3024]))).toEqual({w: 4032, h: 3024});
    expect(imageSize(heic())).toBeNull();
    expect(imageSize(heic([4032, 3024]).slice(0, 40))).toBeNull();
  });
  it('finds a HEIC size past the first 256 KB by walking box headers to meta, reading only box headers and the meta box', async () => {
    const ftyp = box('ftyp', ascii('heic'), [0, 0, 0, 0], ascii('mif1heic'));
    const meta = full('meta', full('hdlr', Array(20).fill(0)), box('iprp', box('ipco', ispe(512, 512), ispe(12000, 9000))));
    const big = HEAD_BYTES + 4096; const mdat = [...be32(8 + big), ...ascii('mdat')];
    const file = new Uint8Array(ftyp.length + mdat.length + big + meta.length);
    file.set(ftyp); file.set(mdat, ftyp.length); file.set(meta, ftyp.length + mdat.length + big);
    expect(isHeif(file.slice(0, HEAD_BYTES))).toBe(true);
    expect(imageSize(file.slice(0, HEAD_BYTES))).toBeNull();
    let bytesRead = 0;
    const read = async (a, b) => { bytesRead += b - a; return file.slice(a, b); };
    expect(await heifSizeFrom(read, file.length)).toEqual({w: 12000, h: 9000});
    expect(bytesRead).toBeLessThanOrEqual(16 * 3 + meta.length);
  });
  it('gives up (null) on a HEIC with no readable size: no meta, too many boxes, a meta box over the cap, or a box past the end', async () => {
    const reader = f => async (a, b) => f.slice(a, b);
    const ftyp = box('ftyp', ascii('heic'), [0, 0, 0, 0], ascii('mif1heic'));
    const noMeta = Uint8Array.from([...ftyp, ...box('mdat', Array(64).fill(9))]);
    expect(await heifSizeFrom(reader(noMeta), noMeta.length)).toBeNull();
    const many = Uint8Array.from([...ftyp, ...Array.from({length: HEIF_SCAN.maxBoxes}, () => box('free')).flat(), ...full('meta', box('iprp', box('ipco', ispe(10, 10))))]);
    expect(await heifSizeFrom(reader(many), many.length)).toBeNull();
    const huge = Uint8Array.from([...ftyp, ...be32(HEIF_SCAN.maxMeta + 9), ...ascii('meta')]);
    expect(await heifSizeFrom(reader(huge), HEIF_SCAN.maxMeta * 2)).toBeNull();
    const cut = Uint8Array.from([...ftyp, ...be32(4096), ...ascii('mdat')]);
    expect(await heifSizeFrom(reader(cut), cut.length)).toBeNull();
    expect(await heifSizeFrom(reader(heic()), heic().length)).toBeNull();
  });
  it("says null when the header doesn't say (other formats, broken or cut-short JPEGs)", () => {
    expect(imageSize(new TextEncoder().encode('RIFF....WEBPVP8 '))).toBeNull();
    expect(imageSize(new TextEncoder().encode('GIF89a\x10\x00\x10\x00'))).toBeNull();
    expect(imageSize(Uint8Array.from([0xff, 0xd8, 0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88, 0x99]))).toBeNull();
    expect(imageSize(jpeg(segment(0xe1, Array(40).fill(0))).slice(0, 30))).toBeNull();
    expect(imageSize(new Uint8Array(0))).toBeNull();
  });
  it('refuses only above 100 megapixels, in plain words', () => {
    expect(MAX_PIXELS).toBe(100e6);
    expect(tooBigMessage(8000, 6000)).toBeNull();
    expect(tooBigMessage(10000, 10000)).toBeNull();
    expect(tooBigMessage(12000, 9000)).toBe('This photo is too big (108 megapixels). Use one under 100 megapixels, or take it with the camera here.');
  });
});
