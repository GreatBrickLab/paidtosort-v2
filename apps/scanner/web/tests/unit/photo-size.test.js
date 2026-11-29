import {describe, it, expect} from 'vitest';
import {imageSize, tooBigMessage, MAX_PIXELS} from '../../../../../public/scanner/js/shared/photo-size.js';

const be16 = n => [n >> 8, n & 255];
const segment = (marker, body) => [0xff, marker, ...be16(body.length + 2), ...body];
const jpeg = (...segs) => Uint8Array.from([0xff, 0xd8, ...segs.flat(), 0xff, 0xd9]);
const sof = (marker, w, h) => segment(marker, [8, ...be16(h), ...be16(w), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
const png = (w, h) => {
  const b = new Uint8Array(33); b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const v = new DataView(b.buffer); v.setUint32(8, 13); b.set([73, 72, 68, 82], 12); v.setUint32(16, w); v.setUint32(20, h); return b;
};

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
  it("says null when the header doesn't say (other formats, broken or cut-short JPEGs)", () => {
    expect(imageSize(new TextEncoder().encode('RIFF....WEBPVP8 '))).toBeNull();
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
