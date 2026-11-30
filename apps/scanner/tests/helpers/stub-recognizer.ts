// TEST ONLY. Deterministic answers driven by `STUB:<directive>` in the test crop's JPEG comment. Injected by the harness.
import type { Candidate, Recognizer, RecognizerResult } from '../../src/scanner/adapters/recognizer';

/**
 * Answers from the crop's own bytes, so tests and local dev are repeatable and free.
 * A crop whose header comment holds "STUB:" picks the answer: busy[=s] | error | timeout | none | low | close | fig | formula | part=<no>[,score=<n>]
 * Anything else → Plate 1 x 2 (3023) at 0.91.
 */
// Slice 6c.2 value test figs (fixtures/catalog.json).
export const TEST_FIGS: Record<string, string> = { cty0002: 'Keep test fig', cty0003: 'Close test fig', cty0004: 'Missing value test fig', cty0005: 'No pieces test fig' };
const FIG = (score: number): Candidate => ({ part_no: 'cty0001', name: 'Town Figure (test)', item_type: 'M', score });

export class StubRecognizer implements Recognizer {
  public calls = 0;
  public kinds: ('part' | 'fig')[] = [];
  private gate: Promise<void> | null = null;
  /** Hold every recognizer call until the returned function runs, so a test can act while a search is out. */
  hold(): () => void { let open!: () => void; this.gate = new Promise<void>((r) => { open = r; }); return () => { this.gate = null; open(); }; }
  async identify(crop: Blob, opts?: { kind?: 'part' | 'fig' }): Promise<RecognizerResult> {
    this.calls++;
    const kind = opts?.kind === 'fig' ? 'fig' : 'part';
    this.kinds.push(kind);
    if (this.gate) await this.gate;
    const head = new TextDecoder('latin1').decode(new Uint8Array(await crop.slice(0, 200).arrayBuffer()));
    const at = head.indexOf('STUB:'); const d = at >= 0 ? head.slice(at + 5).split(/\s/)[0] : '';
    const ok = (cands: Candidate[]): RecognizerResult => ({ status: 'ok', candidates: cands });
    if (d === 'parts-none') return kind === 'fig' ? ok([FIG(0.93)]) : { status: 'none' };
    if (d === 'parts-weak') return kind === 'fig' ? ok([FIG(0.82)]) : ok([{ part_no: '3001', name: 'Brick 2 x 4', item_type: 'P', score: 0.22 }]);
    if (d === 'parts-lowfig') return kind === 'fig' ? ok([FIG(0.4)]) : { status: 'none' };
    if (d === 'parts-closefig') return kind === 'fig' ? ok([FIG(0.82), { part_no: 'cty0002', name: 'Other figure', item_type: 'M', score: 0.8 }]) : { status: 'none' };
    if (d === 'parts-weakfigerr') return kind === 'fig' ? { status: 'error', kind: 'error', upstream_status: 502 } : ok([{ part_no: '3001', name: 'Brick 2 x 4', item_type: 'P', score: 0.22 }]);
    if (d === 'parts-figerr') return kind === 'fig' ? { status: 'error', kind: 'error', upstream_status: 502 } : { status: 'none' };
    if (d.startsWith('comp-')) {
      const TORSO = (score: number): Candidate => ({ part_no: '973pb0001c01', name: 'Torso with print', item_type: 'P', score, category: 'Minifigure, Torso' });
      const FIGS: Record<string, RecognizerResult> = {
        'comp-fig': ok([FIG(0.93)]), 'comp-lowfig': ok([FIG(0.5)]), 'comp-nofig': { status: 'none' }, 'comp-figerr': { status: 'error', kind: 'error', upstream_status: 502 },
        'comp-closefig': ok([FIG(0.82), { part_no: 'cty0002', name: 'Other figure', item_type: 'M', score: 0.8 }]), 'comp-weak': ok([FIG(0.6)]), 'comp-partfig': ok([{ part_no: '3001', name: 'Brick 2 x 4', item_type: 'P', score: 0.9 }]),
        'comp-cat': ok([FIG(0.93)]), 'comp-plate': ok([FIG(0.93)]),
        'comp-loose': ok([FIG(0.72)]), 'comp-equal': ok([FIG(0.93)]), 'comp-closehigh': ok([FIG(0.82), { part_no: 'cty0002', name: 'Other figure', item_type: 'M', score: 0.8 }]),
      };
      const part: Record<string, Candidate> = { 'comp-weak': TORSO(0.45), 'comp-loose': TORSO(0.95), 'comp-equal': TORSO(0.93), 'comp-closehigh': TORSO(0.72), 'comp-cat': { part_no: '99999', name: 'Odd head', item_type: 'P', score: 0.9, category: 'Minifigure, Head' },
        'comp-plate': { part_no: '3023', name: 'Plate 1 x 2', item_type: 'P', score: 0.9, category: 'Plate' } };
      return kind === 'fig' ? FIGS[d] ?? { status: 'none' } : ok([part[d] ?? TORSO(0.91)]);
    }
    if (d.startsWith('busy')) return { status: 'error', kind: 'busy', retry_after_s: Number(d.split('=')[1] ?? 30) || 30, upstream_status: 429 };
    if (d === 'throw') throw new Error('recognizer crashed');
    if (d === 'error') return { status: 'error', kind: 'error', upstream_status: 502 };
    if (d === 'timeout') return { status: 'error', kind: 'timeout', upstream_status: 504 };
    if (d === 'none') return { status: 'none' };
    if (d === 'low') return ok([{ part_no: '3001', name: 'Brick 2 x 4', item_type: 'P', score: 0.62 }, { part_no: '3005', name: 'Brick 1 x 1', item_type: 'P', score: 0.3 }, { part_no: '3023', name: 'Plate 1 x 2', item_type: 'P', score: 0.2 }]);
    if (d === 'close') return ok([{ part_no: '3001', name: 'Brick 2 x 4', item_type: 'P', score: 0.81 }, { part_no: '3005', name: 'Brick 1 x 1', item_type: 'P', score: 0.79 }]);
    if (d === 'fig') return ok([{ part_no: 'cty0001', name: 'Town Figure (test)', item_type: 'M', score: 0.93 }]);
    if (d.startsWith('fig=')) return ok([{ part_no: d.slice(4), name: TEST_FIGS[d.slice(4)] ?? '', item_type: 'M', score: 0.93 }]);
    if (d === 'formula') return ok([{ part_no: '3022', name: '=HYPERLINK("http://example.invalid","Plate 2 x 2")', item_type: 'P', score: 0.95 }]);
    if (d.startsWith('part=')) {
      const kv = Object.fromEntries(d.split(',').map((x) => x.split('=')));
      return ok([{ part_no: kv.part, name: '', item_type: 'P', score: Number(kv.score ?? 0.95) }]);
    }
    return ok([{ part_no: '3023', name: 'Plate 1 x 2', item_type: 'P', score: 0.91 }]);
  }
}
