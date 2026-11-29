// Loaded before every vitest file: any fetch to a host other than this machine throws, so no test (local or CI) can reach
// the real part namer or any other outside service. Tests that exercise the namer pass a fake fetch or mock globalThis.fetch.
const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const real = globalThis.fetch;

export function outsideHost(input: Parameters<typeof fetch>[0]): string | null {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  let host: string;
  try { host = new URL(url).hostname.toLowerCase(); } catch { return null; }
  return LOCAL.has(host) ? null : host;
}

globalThis.fetch = (async (...a: Parameters<typeof fetch>) => {
  const host = outsideHost(a[0]);
  if (host) throw new Error(`blocked outside network call in tests: ${host}`);
  return real(...a);
}) as typeof fetch;
