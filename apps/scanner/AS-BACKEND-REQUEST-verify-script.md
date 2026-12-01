# Request to Accounts and Security: update `verify_preview_signin.py` for the public API (PR #66)

**Why this is a request and not an edit.** A&S's preview sign-in verify script, `verify_preview_signin.py`, is not in
this repo (it lives with A&S's own files), so platform job P does not edit it. C9 asks for the sign-in client, its spec,
`tests/preview-auth.test.ts` and this script to change together; the first three are in PR #66. This file is the exact
change the script needs once #66 merges, so it keeps passing on a preview host. Nothing here touches a key, a secret,
D1, a binding or a deploy.

## What changes on the scanner side (PR #66)

| Check in the script | Before #66 | After #66 |
|---|---|---|
| "Who am I" path | `GET /api/v1/scanner/me` | `GET /api/v1/scanner/me/` (trailing slash). The old path is now the JSON 404 `{"detail":"Not found."}`. |
| Signed out (no cookie, bad cookie, signed-out cookie) | `401`, `application/problem+json`, `code: unauthenticated` | `403`, `content-type: application/json`, body exactly `{"detail":"Authentication credentials were not provided."}`, no `WWW-Authenticate`, `x-request-id` starting `req_`. |
| Signed in `/me/` body | snake_case, `user.role` lowercase (`sorter`), `store_known` | camelCase: `{"user": {"id", "name", "role"}, "key": {"id", "mode", "scopes"}, "storeKnown"}`. `user.role` is UPPER (`SORTER`, `TEAM`, `ADMIN`; anything else `PENDING`). |
| Preview `key.id` | `kid_` + 12 hex | Unchanged: `kid_` + 12 lowercase hex for preview test keys (preview only). `key.mode` is the stored mode. No hash or key text anywhere in the body. |
| A&S auth routes | `POST /api/v1/auth/preview-sign-in` (200 + cookie, 401 for a wrong key), `POST /api/v1/auth/sign-out` (204) | Unchanged. These routes keep their own status codes; only scanner routes moved to the public shape. |
| Two credentials at once (key header + cookie) | not checked | Optional new check: `400` with body `["Send one credential: a session cookie or an API key, not both."]`. |

## Exact edits (written against the behavior above; adjust names to the script's own helpers)

1. Every `"/api/v1/scanner/me"` becomes `"/api/v1/scanner/me/"`.
2. Every signed-out assertion of the form `status == 401` on a **scanner** route becomes:
   ```python
   assert r.status_code == 403
   assert r.headers.get("content-type", "").split(";")[0] == "application/json"
   assert r.text == '{"detail":"Authentication credentials were not provided."}'
   assert "www-authenticate" not in {k.lower() for k in r.headers}
   ```
   (A&S auth routes keep their own `401` for a wrong key: leave those checks as they are.)
3. The signed-in `/me/` check reads camelCase and UPPER roles:
   ```python
   me = r.json()
   assert set(me) == {"user", "key", "storeKnown"}
   assert me["user"]["role"] in {"SORTER", "TEAM", "ADMIN", "PENDING"}
   assert re.fullmatch(r"kid_[0-9a-f]{12}", me["key"]["id"])
   ```
4. Optional: add one check that `GET /api/v1/scanner/me` (no slash) is `404` with `{"detail":"Not found."}`, so a
   client still on the old path fails loudly.

The same expectations are pinned in this repo by `tests/preview-auth.test.ts › C9` (4 tests) and
`web/tests/e2e/sign-in.spec.js`.
