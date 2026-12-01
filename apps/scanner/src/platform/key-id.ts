// Real API key ids (A&S ruling on key.id, Dec 1 2026). A key's id is opaque and random: `kid_` + 26 base32 characters
// (130 bits) from crypto.getRandomValues, made once when the key is created and stored with the key. It is never derived
// from the key, its prefix or its hash, so two keys with the same secret material still get different ids.
// Preview test keys are the one exception (preview-auth.ts: `kid_` + 12 hex of the hash, preview only; A&S owns that file).
// The scanner does not issue or store keys (auth.ts): A&S's key service calls newKeyId() at creation (AS-BACKEND-REQUEST-key-id.md).
// No response, log or error carries a key hash or any part of a secret; GET /me echoes only key.id and key.mode.

const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
export const KEY_ID_RE = /^kid_[a-z2-7]{26}$/;
/** Shortest run of characters that may not be shared between an id and its key's hash (A&S: 4 or more). */
export const MIN_SHARED = 4;

/** True when `id` and `hash` share any run of MIN_SHARED or more characters (case-insensitive). */
export function sharesRun(id: string, hash: string, min = MIN_SHARED): boolean {
  const a = id.toLowerCase(); const b = hash.toLowerCase();
  for (let i = 0; i + min <= a.length; i++) if (b.includes(a.slice(i, i + min))) return true;
  return false;
}

function randomB32(n: number): string {
  const bytes = new Uint8Array(n);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) out += B32[b & 31];
  return out;
}

/**
 * A fresh key id. `hashHex` (the stored hash of the new key) is used only to reject a random draw that happens to share a
 * run of 4+ characters with it (about 1 draw in 750: 23 id windows x 61 hash windows / 32^4); the id is never computed from it.
 */
export function newKeyId(hashHex?: string): string {
  for (;;) {
    const id = `kid_${randomB32(26)}`;
    if (!hashHex || !sharesRun(id.slice(4), hashHex)) return id;
  }
}
