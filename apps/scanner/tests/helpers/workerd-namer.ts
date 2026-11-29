// TEST ONLY. A tiny Worker that runs the real naming adapter inside workerd (tests/workerd-recognizer.test.ts), so a fetch
// option the Workers runtime refuses fails a test instead of the preview. Its outside calls are answered by the test's
// Miniflare outboundService; nothing here can reach the real namer.
import { BrickognizeRecognizer } from '../../src/scanner/adapters/recognizer';

const crop = () => new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])], { type: 'image/jpeg' });

export default {
  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    // Shows what the runtime does with a redirect option, so the test proves it would have caught the old one.
    const probe = url.searchParams.get('redirect');
    if (probe) {
      try { const r = await fetch('https://api.brickognize.com/health/', { redirect: probe as RequestRedirect }); return Response.json({ status: r.status }); }
      catch (e) { return Response.json({ threw: (e as Error).name, message: String((e as Error).message) }); }
    }
    const namer = new BrickognizeRecognizer({ retryDelayMs: 0, timeoutMs: 2000 });
    return Response.json(await namer.identify(crop(), { kind: url.searchParams.get('kind') === 'fig' ? 'fig' : 'part' }));
  },
};
