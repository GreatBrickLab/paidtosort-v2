// TEST ONLY. The local server's recognizer: the sample stand-in, unless a test queued forced answers first.
// Also records the size of every crop it was handed (never the bytes), so tests can check what reached the server.
import type { Recognizer, RecognizerResult } from '../../src/scanner/adapters/recognizer';
import { SampleRecognizer } from '../../src/scanner/adapters/sample-recognizer';
import { jpegSize } from '../../src/scanner/crop';

export type Forced = 'busy' | 'error' | 'timeout' | 'none' | 'hang' | 'sure' | 'unsure' | 'low' | 'longname' | 'wanted' | 'fig' | 'weak' | 'figlow' | 'figclose' | 'torso' | 'torsoweak' | 'figkeep' | 'figcloseval' | 'figmissing' | 'fignopieces' | 'fighead' | 'orderpiece' | 'plaintorso';
// A 200-character name with an unbroken 60-character run: the longest name the namer can send, and the worst case for wrapping.
const LONG = `Very long part name with many words ${'W'.repeat(60)} and then more words to fill the line`.padEnd(200, '.').slice(0, 200);
const ANSWER: Record<Exclude<Forced, 'hang'>, RecognizerResult> = {
  busy: { status: 'error', kind: 'busy', retry_after_s: 2, upstream_status: 429 },
  error: { status: 'error', kind: 'error', upstream_status: 502 },
  timeout: { status: 'error', kind: 'timeout', upstream_status: 504 },
  none: { status: 'none' },
  sure: { status: 'ok', candidates: [{ part_no: '3001', name: 'Brick 2 x 4', item_type: 'P', score: 0.93 }] },
  unsure: { status: 'ok', candidates: [{ part_no: '3023', name: 'Plate 1 x 2', item_type: 'P', score: 0.74 }, { part_no: '3024', name: 'Plate 1 x 1', item_type: 'P', score: 0.72 }] },
  longname: { status: 'ok', candidates: [{ part_no: '3022', name: LONG, item_type: 'P', score: 0.74 }, { part_no: '3023', name: LONG.replace('Very', 'Extra'), item_type: 'P', score: 0.72 }] },
  low: { status: 'ok', candidates: [{ part_no: '3022', name: 'Plate 2 x 2', item_type: 'P', score: 0.67 }] },
  wanted: { status: 'ok', candidates: [{ part_no: '3005', name: 'Brick 1 x 1', item_type: 'P', score: 0.91 }] },
  fig: { status: 'ok', candidates: [{ part_no: 'cty0001', name: 'Town Figure (test)', item_type: 'M', score: 0.93 }] },
  weak: { status: 'ok', candidates: [{ part_no: '3001', name: 'Brick 2 x 4', item_type: 'P', score: 0.22 }] },
  figlow: { status: 'ok', candidates: [{ part_no: 'cty0001', name: 'Town Figure (test)', item_type: 'M', score: 0.4 }] },
  torso: { status: 'ok', candidates: [{ part_no: '973pb0001c01', name: 'Torso with print', item_type: 'P', score: 0.91, category: 'Minifigure, Torso' }] },
  torsoweak: { status: 'ok', candidates: [{ part_no: '973pb0001c01', name: 'Torso with print', item_type: 'P', score: 0.45, category: 'Minifigure, Torso' }] },
  figkeep: { status: 'ok', candidates: [{ part_no: 'cty0002', name: 'Keep test fig', item_type: 'M', score: 0.93 }] },
  figcloseval: { status: 'ok', candidates: [{ part_no: 'cty0003', name: 'Close test fig', item_type: 'M', score: 0.93 }] },
  figmissing: { status: 'ok', candidates: [{ part_no: 'cty0004', name: 'Missing value test fig', item_type: 'M', score: 0.93 }] },
  fignopieces: { status: 'ok', candidates: [{ part_no: 'cty0005', name: 'No pieces test fig', item_type: 'M', score: 0.93 }] },
  fighead: { status: 'ok', candidates: [{ part_no: '3626', name: 'Minifigure, Head', item_type: 'P', score: 0.93 }] },
  orderpiece: { status: 'ok', candidates: [{ part_no: '3624', name: 'Minifigure, Headgear Cap', item_type: 'P', score: 0.93 }] },
  plaintorso: { status: 'ok', candidates: [{ part_no: '973', name: 'Torso', item_type: 'P', score: 0.93 }] }, // no category: stays a part, no fig search
  figclose: { status: 'ok', candidates: [{ part_no: 'cty0001', name: 'Town Figure (test)', item_type: 'M', score: 0.82 }, { part_no: 'cty0002', name: 'Other figure', item_type: 'M', score: 0.8 }] },
};

export class SwitchRecognizer implements Recognizer {
  queue: Forced[] = []; seen: { bytes: number; w: number; h: number; kind: 'part' | 'fig' }[] = [];
  private sample = new SampleRecognizer();
  reset() { this.queue = []; this.seen = []; }
  async identify(crop: Blob, opts?: { kind?: 'part' | 'fig' }): Promise<RecognizerResult> {
    const size = jpegSize(new Uint8Array(await crop.arrayBuffer()));
    const kind = opts?.kind === 'fig' ? 'fig' : 'part';
    this.seen.push({ bytes: crop.size, w: size?.w ?? 0, h: size?.h ?? 0, kind });
    const next = this.queue.shift();
    if (next === 'hang') { await new Promise((r) => setTimeout(r, 1500)); return ANSWER.timeout; }
    return next ? ANSWER[next] : this.sample.identify(crop);
  }
}
