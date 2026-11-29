// The finder's own thread: pixel work never runs on the page's main thread. In: {id, job, img: ImageData}. Out: {id, result} or {id, error}.
import {findBoxes, quality, isEmptyCrop} from './shared/finder.js';

const JOBS = {find: findBoxes, quality, empty: isEmptyCrop};

self.onmessage = e => {
  const {id, job, img} = e.data;
  try { self.postMessage({id, result: JOBS[job](img)}); } catch (err) { self.postMessage({id, error: String(err?.message || err)}); }
};
