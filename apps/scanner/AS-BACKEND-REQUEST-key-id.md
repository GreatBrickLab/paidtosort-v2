# A&S backend request: opaque random `key.id` for real API keys

From: v2 code builder (platform job P). To: Accounts and Security, routed by Web Boss. Dec 1, 2026.
Status: **phase 2, needs A&S** (A&S #66 early review, Dec 1: the key table is its own phase-2 PR, not #66). #66 keeps `src/platform/key-id.ts` and its tests only; nothing in #66 issues or stores a real key id. `PREVIEW_TEST_KEYS` needs no `id` field: preview ids stay `kid_` + 12 hex of the hash, computed at verify time.

Original status: needs A&S. The scanner doesn't issue or store API keys (`src/platform/auth.ts` is only the verifier seam), so storing the id is a change to A&S's key store. Nothing here touches the scanner's D1. No migration has been written.

## The ruling (A&S, Dec 1 2026)
- **Real keys (P onward):** `key.id` is opaque and random: `kid_` plus at least 16 random base32 or hex characters from `crypto.getRandomValues`. It's made when the key is created and stored with the key. It's never derived from the key, its prefix or its hash.
- **Stable for the key's life:** the stored id never changes for that key. Every response and event for that key carries the same id.
- **Rotation means a new id:** a rotated key is a new key, so it gets a new random id at creation. The old key keeps its own id until it's revoked; its id is never reused or rewritten.
- **Preview test keys:** they keep `kid_` plus the first 12 hex of the hash. This is a preview-only exception (`preview-auth.ts`, unchanged).
- **No hash or secret in output:** no response, log or error ever carries the key hash or any part of the secret.

## What P provides
- **`src/platform/key-id.ts`:** `newKeyId(hashHex?)` returns `kid_` plus 26 base32 characters (130 bits) from `crypto.getRandomValues`.
  - The optional hash is used only to reject a draw that shares a run of 4 or more characters with it. That happens about once in 750 draws (23 id windows times 61 hash windows over 32^4), and the id is never computed from the hash.
  - `KEY_ID_RE = /^kid_[a-z2-7]{26}$/`.
- **`tests/key-id.test.ts`:**
  - A real key's id contains no run of 4 or more characters of its SHA-256 hash.
  - The same secret material created twice gets two different ids.
- **Scanner side:** the scanner echoes the verifier's `Principal.key_id` unchanged as `key.id` on `GET /scanner/me/` and as `keyId` on the events that key writes. `key.mode` comes from the same record. Neither is ever read from the request, and no scanner code makes or re-makes an id.
- **`tests/key-id-passthrough.test.ts`:**
  - `GET /me/` returns the stored id unchanged on repeated calls.
  - A rotated key (same user, new stored id) gets its own id, and the old key's id doesn't change.
  - Events carry the stored id of the key that wrote them.
  - Nothing under `src/` calls `newKeyId` except `key-id.ts` itself, so no scanner path can make an id for an existing key.

## What A&S's key service needs (exact)
1. **Store the id:** an `id` (or `key_id`) column on A&S's API key table: `TEXT NOT NULL UNIQUE`, set once at creation with `newKeyId(hash)` or an equivalent generator, and never updated.
   - **Rotation:** rotating a key inserts a new key row with a fresh `newKeyId()`. It never copies the old id or rewrites it.
   - If the table already has an opaque random primary key that meets the ruling, use it, and no new column is needed.
2. **Return it:** the verifier's `verifyKey()` returns that stored id as `Principal.key_id`, and the stored `mode` (`test` or `live`) as `Principal.mode`.
3. **Existing keys:** if any already carry a hash-derived id, give each one a fresh random id. A&S decides whether that's a backfill or a re-issue.
4. **No hash or secret leaks:** logs and errors from the verifier never include the hash or any part of the secret.

Until A&S's verifier lands, shipped deploys use the fail-closed verifier: every key is refused, so no real key id is ever echoed.
