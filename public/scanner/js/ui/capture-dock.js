// The camera dock on the batch screen's live edge: camera or upload, the photo check, then the box check (Chris, Nov 23 2:42 PM
// and Nov 24 9:45 AM). In flow, never floating; only the camera view and the photo use .viewer positioning.
// Crops stay in this dock's memory (never storage); the batch gets a photo.taken event with counts only, and onPhoto hands
// the crops to the naming queue, which sends each real crop once that event has reached the server.
import {h, clear, put} from './dom.js';
import {startCamera, stopCamera, setTorch, focusAt, grabFrame, frameFromFile, checkQuality, findParts, cropBoxes, release, readLabel, labelReaderAvailable, PhotoError} from '../capture.js';
import {twoPartsHint} from '../shared/finder.js';
import {boxEditor} from './box-editor.js';

const CAMERA_ERROR = {blocked: 'The camera is blocked. Allow it for this site in your browser settings.', missing: 'No camera found on this device.', unsupported: 'This browser can\'t use the camera.'};
const MAT_TIP = 'Tip: spread the parts on a plain light mat, not touching, so each one gets its own box.';
const plural = (n, w, many = `${w}s`) => `${n} ${n === 1 ? w : many}`;
const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const photoId = () => `pho_${[...crypto.getRandomValues(new Uint8Array(16))].map(b => ALNUM[b % 62]).join('')}`;
const btn = (attrs, label, cls = 'btn-line') => h('button', {type: 'button', class: `btn ${cls}`, ...attrs}, label);

/** opts: {log, blocked(): string | null (why photos can't be taken now), onLabel(code), onPhoto({photoId, eventId, drawer, crops}), desktop} */
export function createDock({log, blocked, onLabel, onPhoto = () => {}, desktop = globalThis.matchMedia?.('(pointer: fine)').matches ?? true}) {
  let cam = null; let mode = 'idle'; let frame = null; let drawer = null; let editor = null; let cutOff = 0; let note = null; let torchOn = false; let reading = false;
  const kept = new Map();
  const video = h('video', {class: 'viewer-video', playsinline: true, muted: true, 'aria-label': 'Camera view. Tap to focus.'});
  const live = h('div', {class: 'viewer viewer-live', hidden: true}, video, h('div', {class: 'viewer-guide', 'aria-hidden': 'true'}));
  const check = h('div', {class: 'viewer viewer-check', 'data-slot': 'box-check', hidden: true});
  const controls = h('div', {class: 'row-inline dock-controls'});
  const rows = h('div', {class: 'stack-sm'});
  const fileInput = h('input', {type: 'file', accept: 'image/*', class: 'sr-only', tabindex: '-1', 'aria-hidden': 'true', id: 'photo-file'});
  const el = h('section', {class: 'dock stack-sm', 'aria-labelledby': 'dock-h', 'data-slot': 'dock'},
    h('h3', {id: 'dock-h'}, 'Photo'), live, check, rows, controls, fileInput);

  const back = () => { mode = cam ? 'live' : 'idle'; };
  function drop() { editor = null; cutOff = 0; clear(check); release(frame); frame = null; }
  async function shoot(f) {
    frame = f; drawer = log.state().current_drawer; mode = 'finding'; note = null; render();
    try {
      const q = await checkQuality(frame);
      if (q.dark || q.blurry) { mode = 'warn'; render(); return; }
      await find();
    } catch (e) { fail(e); }
  }
  async function find() {
    mode = 'finding'; render();
    try {
      const found = await findParts(frame); const boxes = found.boxes; cutOff = found.cutOff;
      editor = boxEditor(frame, boxes, {onChange: () => render()});
      put(clear(check), editor.el);
      mode = 'check';
      note = boxes.length ? null : {tone: 'warn', text: 'The finder saw no parts here. Drag on the photo to draw a box on each part, or spread them on a plain light mat and retake.'};
      render(); editor.photo.focus({preventScroll: true});
    } catch (e) { fail(e); }
  }
  function fail(e) { drop(); back(); note = {tone: 'bad', text: `Couldn't look for parts in this photo: ${e.message}`}; render(); }
  async function looksGood() {
    const boxes = editor.done(); if (!boxes.length) return;
    mode = 'saving'; render();
    try {
      const crops = await cropBoxes(frame, boxes);
      const id = photoId(); kept.set(id, crops);
      drop(); back();
      const ev = await log.append('photo.taken', {photo_id: id, boxes: boxes.length, drawer_code: drawer});
      onPhoto({photoId: id, eventId: ev.client_event_id, drawer, crops});
      const n = log.state().photo_list.find(p => p.id === id)?.number;
      const empty = crops.filter(c => c.empty).length;
      note = {tone: 'ok', text: `Photo ${n} in drawer ${drawer}: ${plural(boxes.length, 'box', 'boxes')} kept${empty ? `, ${empty} ${empty === 1 ? 'looks' : 'look'} empty and won't be sent` : ''}. Each part's card shows up in the list as it is named.`};
    } catch (e) { drop(); back(); note = {tone: 'bad', text: `Couldn't keep this photo: ${e.message}`}; }
    render();
  }
  async function act(a) {
    if (a === 'start-camera') {
      const r = await startCamera(video);
      if (r.error) { note = {tone: 'warn', text: CAMERA_ERROR[r.error] + (desktop ? ' You can upload a photo instead.' : '')}; render(); return; }
      cam = r; torchOn = false; note = null; if (mode === 'idle') mode = 'live'; render(); return;
    }
    if (a === 'stop-camera') { stopCamera(cam, video); cam = null; if (mode === 'live') mode = 'idle'; render(); return; }
    if (a === 'torch' && cam) { if (await setTorch(cam, !torchOn)) torchOn = !torchOn; render(); return; }
    if (a === 'shutter' && cam && !blocked()) {
      let f; try { f = grabFrame(video); } catch (e) { note = {tone: 'bad', text: e.message}; render(); return; }
      await shoot(f); return;
    }
    if (a === 'upload' && !blocked()) { fileInput.click(); return; }
    if (a === 'use-anyway' && frame) { await find(); return; }
    if (a === 'retake') { drop(); back(); note = {tone: 'info', text: 'Photo thrown away. Nothing was kept.'}; render(); return; }
    if (a === 'looks-good' && editor) { await looksGood(); return; }
    if (a === 'delete-box' && editor) { editor.remove(); return; }
    if (a === 'undo-box' && editor) { editor.undo(); return; }
    if (a === 'scan-label' && cam && !reading) {
      reading = true; note = {tone: 'info', text: 'Point the camera at the drawer label…'}; render();
      const r = await readLabel(video); reading = false;
      note = r.code ? null : {tone: 'warn', text: 'Couldn\'t read a label. Type the code instead.'};
      if (r.code) onLabel(r.code);
      render();
    }
  }
  el.addEventListener('click', e => { const b = e.target.closest('[data-action]'); if (b && el.contains(b) && !b.disabled) { e.stopPropagation(); act(b.dataset.action); } });
  live.addEventListener('pointerdown', e => {
    if (!cam) return; const r = video.getBoundingClientRect();
    focusAt(cam, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
  });
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files[0]; fileInput.value = '';
    if (!f || blocked()) return;
    try { await shoot(await frameFromFile(f)); }
    catch (e) { note = {tone: 'bad', text: e instanceof PhotoError ? e.message : 'That file isn\'t a photo this browser can open.'}; render(); }
  });

  let lastSig = '';
  function render() {
    const why = blocked();
    const sel = editor?.selected() ?? null; const count = editor?.count() ?? 0; const gone = editor?.lastRemoved() ?? null;
    const hint = mode === 'check' ? twoPartsHint(editor.boxes()) : [];
    const edge = mode === 'check' ? cutOff : 0;
    const sig = JSON.stringify([mode, Boolean(cam), cam?.torch, torchOn, why, note, sel, count, gone, hint, edge, reading]);
    if (sig === lastSig) return; lastSig = sig;
    live.hidden = !(cam && mode === 'live');
    check.hidden = mode !== 'check';
    const say = (tone, text, ...kids) => h('div', {class: `row-note tone-${tone}`}, h('p', {role: 'status'}, text), kids);
    put(clear(rows),
      mode === 'finding' || mode === 'saving' ? say('info', mode === 'finding' ? 'Looking for parts in the photo…' : 'Keeping the boxes…') : null,
      mode === 'warn' ? say('warn', 'This photo looks dark or blurry. Add light, hold still, and use a plain light mat.',
        h('div', {class: 'row-inline'}, btn({'data-action': 'retake'}, 'Retake'), btn({'data-action': 'use-anyway'}, 'Use anyway', 'btn-quiet'))) : null,
      mode === 'check' ? h('p', {role: 'status', 'data-slot': 'box-count'}, `${plural(count, 'box', 'boxes')}. Fix any box, then tap Looks good.`) : null,
      hint.length ? say('warn', `Two parts in one box? Spread them out and retake. (Box ${hint.join(', ')})`) : null,
      edge ? say('warn', edge === 1 ? 'A part is cut off at the edge of the photo. Move it in from the edge and retake.'
        : `${edge} parts are cut off at the edge of the photo. Move them in from the edge and retake.`) : null,
      mode === 'check' && gone ? say('info', `Box ${gone} deleted.`, btn({'data-action': 'undo-box'}, 'Undo')) : null,
      note ? say(note.tone, note.text) : null,
      why && (mode === 'idle' || mode === 'live') ? say('warn', why) : null,
      mode === 'idle' || mode === 'live' ? h('p', {class: 'muted'}, MAT_TIP) : null);
    const off = Boolean(why);
    put(clear(controls),
      mode === 'idle' ? btn({'data-action': 'start-camera'}, 'Start camera', 'btn-navy') : null,
      mode === 'live' ? btn({'data-action': 'shutter', disabled: off}, 'Take photo', 'btn-navy') : null,
      mode === 'live' && cam.torch ? btn({'data-action': 'torch', 'aria-pressed': String(torchOn)}, torchOn ? 'Light off' : 'Light on', 'btn-line') : null,
      mode === 'live' && labelReaderAvailable() ? btn({'data-action': 'scan-label', disabled: reading}, 'Read drawer label', 'btn-line') : null,
      (mode === 'idle' || mode === 'live') && desktop ? btn({'data-action': 'upload', disabled: off}, 'Upload a photo', 'btn-line') : null,
      mode === 'live' ? btn({'data-action': 'stop-camera'}, 'Stop camera', 'btn-quiet') : null,
      mode === 'check' && sel ? btn({'data-action': 'delete-box'}, `Delete box ${sel}`) : null,
      mode === 'check' ? btn({'data-action': 'retake'}, 'Retake') : null,
      mode === 'check' ? btn({'data-action': 'looks-good', disabled: !count}, 'Looks good', 'btn-gold') : null);
  }
  return {
    el, render,
    busy: () => mode !== 'idle' && mode !== 'live',
    cropsFor: id => kept.get(id) ?? null,
    stop() { stopCamera(cam, video); cam = null; drop(); },
  };
}
