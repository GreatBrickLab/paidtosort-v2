// SampleRecognizer: a free, offline stand-in for part naming, for local runs and the preview only (Web Boss, Nov 29: "a
// deterministic stub/fake provider for tests and preview"). Selected only by RECOGNIZER=sample with AUTH_MODE=preview on a preview host; never the default.
// It does not look at the picture: the answer comes from the crop's SHA-256, so the same crop always gets the same answer.
// Every name ends in "(sample name)" so no one mistakes it for a real match. It calls nothing and keeps nothing.
import type { Candidate, Recognizer, RecognizerResult } from './recognizer';

const PARTS: [string, string][] = [['3001', 'Brick 2 x 4'], ['3005', 'Brick 1 x 1'], ['3023', 'Plate 1 x 2'], ['3024', 'Plate 1 x 1'], ['15573', 'Plate, Modified 1 x 2 with 1 Stud (Jumper)']];
const named = (i: number, score: number): Candidate => ({ part_no: PARTS[i % PARTS.length][0], name: `${PARTS[i % PARTS.length][1]} (sample name)`, item_type: 'P', score });

/** The answer for a crop digest: 8 in 10 sure matches, 1 in 10 "check by hand" (two close guesses), 1 in 10 no match. */
export function sampleAnswer(digest: Uint8Array): RecognizerResult {
  const [a, b] = digest;
  if (a % 10 === 9) return { status: 'ok', candidates: [named(b, 0.74), named(b + 1, 0.72), named(b + 2, 0.4)] };
  if (a % 10 === 8) return { status: 'none' };
  return { status: 'ok', candidates: [named(b, 0.8 + (a % 18) / 100), named(b + 1, 0.2)] };
}

export class SampleRecognizer implements Recognizer {
  readonly sample = true;
  async identify(crop: Blob): Promise<RecognizerResult> {
    return sampleAnswer(new Uint8Array(await crypto.subtle.digest('SHA-256', await crop.arrayBuffer())));
  }
}
