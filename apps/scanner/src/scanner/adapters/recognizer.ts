// Part naming, server side only, behind one interface. The browser never calls a recognizer.
// - BrickognizeRecognizer: RECOGNIZER=brickognize, the free public API (Chris picked it, G-20, Nov 28). No key, no account,
//   no paid features. It gets one JPEG crop (never the photo), passed through in memory for this one call and never written
//   anywhere. Redirects are refused, and the answer is read with a 256 KB cap. Our per-sorter and shared caps run before
//   it (api.ts rateCap); each try has a timeout, and only a dropped connection or a 502/503 is tried once more here.
//   A 429 is never retried here: its Retry-After (at most 300 s) goes back to the card.
// - NotConfiguredRecognizer: used when RECOGNIZER is unset or unknown, or `sample` off a preview host (see pickRecognizer);
//   every naming call answers 503 `recognizer_not_configured`.
// - SampleRecognizer (sample-recognizer.ts): free offline stand-in, only with RECOGNIZER=sample, AUTH_MODE=preview and a preview host.
// The test stub that answers by directive lives in tests/helpers and is injected by tests only.
export interface Candidate { part_no: string; name: string; item_type: 'P' | 'M'; score: number }
export type RecognizerResult =
  | { status: 'ok'; candidates: Candidate[] }
  | { status: 'none' }
  | { status: 'error'; kind: 'busy' | 'error' | 'timeout'; retry_after_s?: number; upstream_status?: number };
export interface Recognizer { identify(crop: Blob, opts: { kind: 'part' | 'fig' }): Promise<RecognizerResult> }

const clamp01 = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : null);
const PART_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;

/** Maps a Brickognize-style JSON answer ({items:[{id,name,type,score}]}) to our shape. Exported for tests. */
export function mapBrickognize(json: unknown): RecognizerResult {
  const items = (json as { items?: unknown[] } | null)?.items;
  if (!Array.isArray(items)) return { status: 'error', kind: 'error' };
  const candidates: Candidate[] = [];
  for (const it of items.slice(0, 5) as Record<string, unknown>[]) {
    const id = String(it?.id ?? ''); const score = clamp01(it?.score);
    if (!PART_RE.test(id) || score === null) continue;
    candidates.push({ part_no: id, name: String(it?.name ?? '').slice(0, 200), item_type: it?.type === 'fig' ? 'M' : 'P', score });
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates.length ? { status: 'ok', candidates } : { status: 'none' };
}

const MAX_CROP_BYTES = 300 * 1024;
const isJpeg = (b: Uint8Array) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
const RETRY_STATUS = new Set([502, 503]);
const MAX_ANSWER_BYTES = 256 * 1024;
const MAX_RETRY_AFTER_S = 300;

/** The answer body as text, refused (null) past `max` bytes: by Content-Length when sent, else while streaming. */
export async function readCapped(res: Response, max = MAX_ANSWER_BYTES): Promise<string | null> {
  const declared = Number(res.headers.get('Content-Length'));
  if (Number.isFinite(declared) && declared > max) { void res.body?.cancel().catch(() => {}); return null; }
  if (!res.body) return '';
  const reader = res.body.getReader(); const parts: Uint8Array[] = []; let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) { void reader.cancel().catch(() => {}); return null; }
    parts.push(value);
  }
  const all = new Uint8Array(total); let at = 0;
  for (const p of parts) { all.set(p, at); at += p.byteLength; }
  return new TextDecoder().decode(all);
}

export interface BrickognizeOptions { base?: string; timeoutMs?: number; tries?: number; retryDelayMs?: number; fetchFn?: typeof fetch; sleep?: (ms: number) => Promise<void> }

export class BrickognizeRecognizer implements Recognizer {
  private base: string; private timeoutMs: number; private tries: number; private retryDelayMs: number;
  private fetchFn: typeof fetch; private sleep: (ms: number) => Promise<void>;
  constructor(o: BrickognizeOptions = {}) {
    this.base = o.base ?? 'https://api.brickognize.com'; this.timeoutMs = o.timeoutMs ?? 8_000;
    this.tries = Math.max(1, Math.min(2, o.tries ?? 2)); this.retryDelayMs = o.retryDelayMs ?? 500;
    this.fetchFn = o.fetchFn ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }
  async identify(crop: Blob, opts: { kind: 'part' | 'fig' }): Promise<RecognizerResult> {
    if (crop.size === 0 || crop.size > MAX_CROP_BYTES || !isJpeg(new Uint8Array(await crop.slice(0, 3).arrayBuffer()))) return { status: 'error', kind: 'error' };
    let last: RecognizerResult = { status: 'error', kind: 'error' };
    for (let t = 1; t <= this.tries; t++) {
      if (t > 1) await this.sleep(this.retryDelayMs);
      const r = await this.once(crop, opts.kind);
      if (!r.retry) return r.result;
      last = r.result;
    }
    return last;
  }
  private async once(crop: Blob, kind: 'part' | 'fig'): Promise<{ result: RecognizerResult; retry: boolean }> {
    const form = new FormData();
    form.append('query_image', new Blob([crop], { type: 'image/jpeg' }), 'crop.jpg');
    let res: Response;
    try {
      res = await this.fetchFn(`${this.base}/predict/${kind === 'fig' ? 'figs' : 'parts'}/`, { method: 'POST', body: form, redirect: 'error', signal: AbortSignal.timeout(this.timeoutMs) });
    } catch (e) {
      const name = (e as Error)?.name;
      if (name === 'TimeoutError' || name === 'AbortError') return { result: { status: 'error', kind: 'timeout' }, retry: false };
      return { result: { status: 'error', kind: 'error' }, retry: true };
    }
    if (RETRY_STATUS.has(res.status)) { void res.body?.cancel().catch(() => {}); return { result: { status: 'error', kind: 'error', upstream_status: res.status }, retry: true }; }
    return { result: await this.read(res), retry: false };
  }
  private async read(res: Response): Promise<RecognizerResult> {
    if (!res.ok) void res.body?.cancel().catch(() => {});
    if (res.status === 429) {
      const h = res.headers.get('Retry-After'); const ra = h === null || h.trim() === '' ? NaN : Number(h);
      return { status: 'error', kind: 'busy', retry_after_s: Number.isFinite(ra) && ra >= 0 ? Math.min(MAX_RETRY_AFTER_S, Math.round(ra)) : 30, upstream_status: 429 };
    }
    if (res.status === 504) return { status: 'error', kind: 'timeout', upstream_status: 504 };
    if (!res.ok) return { status: 'error', kind: 'error', upstream_status: res.status };
    try {
      const text = await readCapped(res);
      return text === null ? { status: 'error', kind: 'error', upstream_status: res.status } : mapBrickognize(JSON.parse(text));
    } catch (e) {
      const name = (e as Error)?.name;
      return { status: 'error', kind: name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'error', upstream_status: res.status };
    }
  }
}

/** Shipped default: refuses to name anything (503 `recognizer_not_configured`) unless RECOGNIZER picks a namer (pickRecognizer). */
export class NotConfiguredRecognizer implements Recognizer {
  readonly notConfigured = true;
  async identify(): Promise<RecognizerResult> { throw new Error('recognizer not configured'); }
}
