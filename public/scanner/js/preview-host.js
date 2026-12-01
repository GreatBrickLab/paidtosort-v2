// The preview-host rule, the same as the server's PREVIEW_HOST_RE in apps/scanner/src/platform/preview-auth.ts (A&S owns it;
// a unit test asserts the two patterns are identical). A host is a preview host only as `<label>.pts-v2.pages.dev` with one
// DNS label: never the bare production host, a look-alike, a nested label or a trailing dot. The server stays the real gate
// (sign-in answers 404 anywhere else); this only keeps the page from offering a form that cannot work.
export const PREVIEW_HOST_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.pts-v2\.pages\.dev$/;

/** `host` is a hostname without a port, like `location.hostname`; lowercased first, as the server does. */
export const isPreviewHost = host => typeof host === 'string' && PREVIEW_HOST_RE.test(host.toLowerCase());
