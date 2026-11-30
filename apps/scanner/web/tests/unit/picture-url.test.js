// The catalog picture check (API-RULES rev 7.4 §21.1; BRIEF-image-url addendum 2, cases C1-C14; API Manager review of #50 F2;
// A&S L1). It draws only a same-origin /img/ URL, used exactly as sent; anything else collapses like null. C15 (a 404 picture
// collapses) is the e2e test in card-c.spec.js.
import {describe, it, expect} from 'vitest';
import {pictureUrl} from '../../../../../public/scanner/js/ui/card.js';

const ORIGIN = 'https://app.example.com';
const CASES = [
  ['C1', 'https://evil.example/img/3001_5.webp', false],
  ['C2', '/\\evil.example/x.png', false],
  ['C3', '/img\\3001_5.webp', false],
  ['C4', '/photo/x.webp', false],
  ['C5', '/api/v1/me', false],
  ['C6', 'javascript:alert(1)', false],
  ['C7', 'data:image/png;base64,AAAA', false],
  ['C8', '//evil.example/img/3001_5.webp', false],
  ['C9', '/img/../photo/x.webp', false],
  ['C10', '/img/%2e%2e/photo/x.webp', false],
  ['C11', 'http://app.example.com/img/3001_5.webp', false],
  ['C12', null, false],
  ['C13', `${ORIGIN}/img/3001_5.webp`, true],
  ['C14', '/img/fig/cty0001.webp', true],
  ['C14', `${ORIGIN}/img/3001_5.webp?v=0a1b2c3d`, true],
];

describe('catalog picture check (addendum 2, C1-C14)', () => {
  for (const [id, url, draws] of CASES)
    it(`${id}: ${String(url)} ${draws ? 'draws, exactly as sent' : 'collapses'}`, () => expect(pictureUrl(url, ORIGIN)).toBe(draws ? url : null));
});
