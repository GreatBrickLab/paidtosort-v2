// Made-up test pictures (never real photos): colored blocks on a plain light mat.
// writeCameraClip() makes the video Chromium plays as its fake camera; photo() draws an upload in the browser.
import {writeFileSync} from 'node:fs';

/** The fake camera's picture: three parts on a light mat, 640x480. Boxes are in these pixels. */
export const CLIP = {width: 640, height: 480, parts: [{x: 80, y: 90, w: 110, h: 90}, {x: 300, y: 110, w: 90, h: 120}, {x: 470, y: 300, w: 100, h: 90}]};

/** A Y4M (4:2:0) clip: Y, then U and V at half size. Parts have strong color so the finder sees them. */
export function writeCameraClip(path) {
  const {width: W, height: H, parts} = CLIP;
  const Y = Buffer.alloc(W * H, 212); const U = Buffer.alloc(W * H / 4, 124); const V = Buffer.alloc(W * H / 4, 132);
  const ink = [[70, 110, 200], [60, 190, 100], [90, 90, 90]];
  parts.forEach((p, i) => {
    for (let y = p.y; y < p.y + p.h; y++) for (let x = p.x; x < p.x + p.w; x++) {
      Y[y * W + x] = ink[i][0];
      if (!(x % 2) && !(y % 2)) { const j = (y / 2) * (W / 2) + x / 2; U[j] = ink[i][1]; V[j] = ink[i][2]; }
    }
  });
  const frame = Buffer.concat([Buffer.from('FRAME\n'), Y, U, V]);
  writeFileSync(path, Buffer.concat([Buffer.from(`YUV4MPEG2 W${W} H${H} F10:1 Ip A1:1 C420jpeg\n`), frame, frame]));
}

/** A PNG upload drawn in the page: parts [{x, y, w, h, color}] on a mat, in a w x h picture. */
export async function photo(page, {width = 800, height = 600, parts = [], mat = '#e8e2d4'} = {}) {
  const b64 = await page.evaluate(({width, height, parts, mat}) => {
    const c = document.createElement('canvas'); c.width = width; c.height = height;
    const g = c.getContext('2d'); g.fillStyle = mat; g.fillRect(0, 0, width, height);
    for (const p of parts) { g.fillStyle = p.color ?? '#b02020'; g.fillRect(p.x, p.y, p.w, p.h); }
    return c.toDataURL('image/png').split(',')[1];
  }, {width, height, parts, mat});
  return {name: 'parts.png', mimeType: 'image/png', buffer: Buffer.from(b64, 'base64')};
}
export const TWO_PARTS = {parts: [{x: 100, y: 300, w: 120, h: 100}, {x: 500, y: 320, w: 110, h: 110, color: '#2050b0'}]};
/** Two parts of one color: the color guess sees the same color twice, so two cards of one part add up to one lot. */
export const SAME_COLOR = {parts: [{x: 100, y: 300, w: 120, h: 100}, {x: 500, y: 320, w: 110, h: 110}]};
export const TOUCHING = {parts: [{x: 100, y: 100, w: 80, h: 80}, {x: 400, y: 120, w: 80, h: 80, color: '#2050b0'}, {x: 120, y: 380, w: 120, h: 120, color: '#208040'}, {x: 240, y: 380, w: 120, h: 120, color: '#a07010'}]};
export const CUT_OFF = {parts: [{x: 0, y: 250, w: 90, h: 100}, {x: 400, y: 260, w: 110, h: 110, color: '#2050b0'}]};
export const DARK = {mat: '#141414', parts: [{x: 200, y: 200, w: 120, h: 120, color: '#2a2a2a'}]};
