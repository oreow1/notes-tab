/* notes-tab: recordings. Several per song, analysis (attacks, auto-sync) and the Sync window.
   Plain script (no build step); shares the page's globals with the other files, see core.js. */
'use strict';

/* ------------------------------------------------------------------ */
/* Recording: add + tap-to-sync                                        */
/* ------------------------------------------------------------------ */
/* Tab songs can have several recordings (e.g. the original, a backing track without bass, a live version), each with
   its own bar sync; one is in use at a time. rec.recordings = [{id, name, key, sync}], rec.recId = the one in use.
   Its name and sync are mirrored in rec.audioName / rec.sync, which the rest of the app uses. PDF scores keep one. */
function activeRecording(rec = S.song) { return rec?.recordings?.find(r => r.id === rec.recId) || null; }
function ensureRecordings(rec) {
  if (rec.kind === 'pdf' || rec.recordings) return;
  // older songs: their one recording is stored under the song's id
  rec.recordings = rec.audioName ? [{ id: 'r1', name: rec.audioName, key: rec.id, sync: rec.sync || emptySync() }] : [];
  rec.recId = rec.recordings[0]?.id || null;
}
/* Make r (or none, with null) the recording in use: mirror its name and sync into rec.audioName / rec.sync. */
function useRecording(rec, r) {
  if (r) r.sync ??= emptySync();
  rec.recId = r?.id || null; rec.audioName = r?.name || null; rec.sync = r ? r.sync : emptySync();
  if (rec === S.song) S.beatMap = null;
}
const audioKey = (rec = S.song) => activeRecording(rec)?.key || rec.id;
const recLabel = name => (name || 'Recording').replace(/\.[a-z0-9]{2,5}$/i, '');
async function addRecording(file, openDialog = true) {
  if (!S.song) { toast('Open a song first, then add its recording.', true); return; }
  const data = await file.arrayBuffer(), rec = S.song;
  const replace = S.audioReplace; S.audioReplace = false;
  if (S.kind === 'pdf') {
    await DB.putAudio(rec.id, { name: file.name, type: file.type || 'audio/mpeg', data });
    rec.audioName = file.name; rec.sync = emptySync(); saveSong();
    toast(`Recording “${file.name}” saved with this score`);
    refreshLibraryList(); Pdf.recordingAdded(); return;
  }
  ensureRecordings(rec);
  let cur = replace ? activeRecording(rec) : null;
  if (!cur) {
    const id = uid();
    cur = { id, name: file.name, key: `${rec.id}:${id}` };
    rec.recordings.push(cur);
  }
  await DB.putAudio(cur.key, { name: file.name, type: file.type || 'audio/mpeg', data });
  cur.name = file.name; cur.sync = emptySync(); // a new or replaced file starts unsynced
  useRecording(rec, cur);
  saveSong();
  const n = rec.recordings.length;
  toast(replace ? `Replaced with “${file.name}”` : `Recording “${file.name}” saved with this song` + (n > 1 ? ` (${n} recordings now)` : ''));
  syncTransportUi(); refreshLibraryList();
  if (openDialog) openSync();
}
/* Switch to another of the song's recordings and play from it. */
async function selectRecording(id) {
  const rec = S.song, r = rec?.recordings?.find(x => x.id === id); if (!r) return;
  saveSong(); // writes the current recording's sync back to its entry
  useRecording(rec, r);
  saveSong();
  await setSource('audio');
  toast(`Playing with “${recLabel(r.name)}”` + (r.sync?.points?.length ? '' : ' (not synced yet: Sound ▾ → Sync… to line it up)'));
}
/* The Sound menu (bottom right): what you hear, the song's recordings, and adding or lining one up. */
function toggleRecMenu() {
  const m = $('#recMenu');
  if (!m.hidden) { m.hidden = true; return; }
  renderRecMenu();
  m.hidden = false;
  const r = $('#btnSound').getBoundingClientRect();
  m.style.left = clamp(r.right - m.offsetWidth, 8, innerWidth - m.offsetWidth - 8) + 'px';
  m.style.bottom = (innerHeight - r.top + 6) + 'px';
}
function renderRecMenu() {
  const m = $('#recMenu'), rec = S.song; m.innerHTML = '';
  if (!rec) { m.hidden = true; return; }
  const item = (label, small, on, fn, cls = '') => h('button', { class: (on ? 'on ' : '') + cls, onclick: () => { m.hidden = true; fn(); } }, label, small ? h('small', {}, small) : null);
  if (S.kind === 'pdf') {
    const a = Pdf.hasAudio(), useA = Pdf.usingAudio();
    m.append(item('Click', 'metronome clicks only', !useA, () => Pdf.setSource('click')));
    if (a) m.append(item('Recording', rec.audioName, useA, () => Pdf.setSource('audio')),
      item('Follow…', 'the page follows the recording', false, openSync, 'add'));
    else m.append(item('+ Add recording…', null, false, () => pickRecording(false), 'add'));
    return;
  }
  m.append(item('Synth', 'built-in instruments', S.source !== 'audio', () => { if (S.source !== 'synth') setSource('synth'); }));
  for (const r of rec.recordings || []) {
    const on = r.id === rec.recId && S.source === 'audio';
    m.append(item(recLabel(r.name), r.sync?.points?.length ? null : 'not synced', on, () => { if (!on) selectRecording(r.id); }));
  }
  const cur = activeRecording(rec);
  if (cur) m.append(item(`Sync “${recLabel(cur.name)}”…`, 'line it up with the tab', false, openSync, 'add'));
  m.append(item('+ Add recording…', null, false, () => pickRecording(false), cur ? '' : 'add'));
}
async function removeActiveRecording() {
  const rec = S.song, cur = activeRecording(rec);
  await DB.delAudio(cur ? cur.key : rec.id).catch(() => { });
  if (cur) rec.recordings = rec.recordings.filter(r => r !== cur);
  const next = rec.recordings?.[0] || null; // the next one takes over; with none left, back to the synth
  useRecording(rec, next);
  if (!next) rec.prefs.source = 'synth';
  saveSong();
  await setSource(next ? 'audio' : 'synth');
  refreshLibraryList();
}
/* ------------------------------------------------------------------ */
/* Recording analysis: note attacks, snapping taps, auto-sync          */
/* ------------------------------------------------------------------ */
/* How strongly the sound gets louder at each moment (one value every 64 samples).
   Peaks are note attacks: drum hits, plucks, chords. */
function onsetEnvelope(data, sr) {
  const hop = 64, win = 256, n = Math.max(0, Math.floor((data.length - win) / hop));
  const e = new Float32Array(n), env = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0; const o = i * hop; for (let j = 0; j < win; j++) { const v = data[o + j]; s += v * v; } e[i] = Math.log(1e-9 + s / win); }
  for (let i = 1; i < n; i++) env[i] = Math.max(0, e[i] - e[i - 1]);
  // subtract the local average (about half a second each side) so loud and quiet passages count alike
  const w = Math.round(0.5 * sr / hop), pre = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + env[i];
  for (let i = 0; i < n; i++) { const a = Math.max(0, i - w), b = Math.min(n, i + w + 1); env[i] = Math.max(0, env[i] - 1.2 * (pre[b] - pre[a]) / (b - a)); }
  // a little tolerance: each point also counts the strongest attack within ±3 steps (±17 ms)
  const wide = new Float32Array(n);
  for (let i = 0; i < n; i++) { let m = 0; for (let j = Math.max(0, i - 3); j <= Math.min(n - 1, i + 3); j++) if (env[j] > m) m = env[j]; wide[i] = m; }
  const smooth = new Float32Array(n);
  for (let i = 1; i < n - 1; i++) smooth[i] = (env[i - 1] + 2 * env[i] + env[i + 1]) / 4;
  const sorted = Float32Array.from(env).filter(v => v > 0).sort();
  const strong = sorted.length ? sorted[Math.floor(sorted.length * 0.9)] : 1;
  // the loudness jump peaks about 6 ms before the attack itself, so step times are shifted by that much
  const LAG = 0.006, time = i => (i * hop + win / 2) / sr + LAG, frame = s => Math.round(((s - LAG) * sr - win / 2) / hop);
  return { env, wide, smooth, n, time, frame, strong };
}
/* Move a tap to the strongest attack within 80 ms, if there is a clear one. */
function snapToOnset(on, t) {
  const a = Math.max(1, on.frame(t - 0.08)), b = Math.min(on.n - 1, on.frame(t + 0.08));
  let best = -1, bv = on.strong * 0.5;
  for (let i = a; i <= b; i++) if (on.env[i] > bv && on.env[i] >= on.env[i - 1] && on.env[i] >= on.env[i + 1]) { bv = on.env[i]; best = i; }
  return best < 0 ? t : on.time(best);
}
/* Find where every bar starts in the recording, following the tab's own timing.
   order/tl: bars in playing order with their start/end times at the tab tempo.
   anchor: where bar 1 roughly starts (seconds), or null to search the recording.
   after: the intro ends here (seconds): bar 1 is looked for only from there, up to 30 s on. */
function autoSyncBars(on, tl, dur, anchor, after = null) {
  const beats = []; // [seconds from bar 1 at the tab tempo, weight, bar number in the order]
  tl.forEach((b, k) => {
    const n = Math.max(1, S.score.masterBars[b.index]?.timeSignatureNumerator || 4);
    for (let j = 0; j < n; j++) beats.push([(b.startMs + (b.endMs - b.startMs) * j / n) / 1000, j === 0 ? 1.6 : 1, k]);
  });
  const songLen = tl[tl.length - 1].endMs / 1000;
  const W = on.wide, N = on.n;
  const score = (k, off) => { let s = 0; for (const [tb, w] of beats) { const f = on.frame(off + k * tb); if (f >= 0 && f < N) s += w * W[f]; } return s; };
  let best = { s: -1, k: 1, off: 0 };
  const search = (k0, k1, kStep, o0, o1, oStep) => {
    for (let k = k0; k <= k1 + 1e-9; k += kStep)
      for (let off = o0; off <= o1 + 1e-9; off += oStep) { const s = score(k, off); if (s > best.s) best = { s, k, off }; }
  };
  const step = 128 / 11025; // two analysis steps
  if (anchor != null) search(0.92, 1.08, 0.004, Math.max(0, anchor - 0.35), anchor + 0.35, step);
  else {
    // after an intro: from where it ends; otherwise anywhere in the first 4 minutes that leaves room for the song.
    // A long stretch is searched coarsely first (still within the attacks' ±17 ms tolerance), then closely.
    const o0 = after != null ? Math.max(0, after - 0.5) : 0;
    const o1 = after != null ? Math.min(after + 30, Math.max(after + 1, dur - 0.5 * songLen)) : Math.max(0.5, Math.min(240, dur - 0.8 * songLen));
    if (o1 - o0 > 20) {
      search(0.92, 1.08, 0.008, o0, o1, 2 * step);
      const c0 = best;
      search(c0.k - 0.008, c0.k + 0.008, 0.004, Math.max(o0, c0.off - 3 * step), Math.min(o1, c0.off + 3 * step), step);
    } else search(0.92, 1.08, 0.004, o0, o1, step);
  }
  const c = best;
  search(c.k - 0.004, c.k + 0.004, 0.0005, c.off - 3 * step, c.off + 3 * step, step / 2);
  // follow small drifts bar by bar (a band never keeps perfect time)
  const k = best.k, times = [best.off];
  const barBeats = tl.map(() => []);
  for (const [tb, w, bi] of beats) barBeats[bi].push([tb - tl[bi].startMs / 1000, w]);
  const barScore = (bi, t0) => { let s = 0; for (const [d, w] of barBeats[bi]) { const f = on.frame(t0 + k * d); if (f >= 0 && f < N) s += w * W[f]; } return s; };
  for (let i = 1; i < tl.length; i++) {
    const pred = times[i - 1] + k * (tl[i].startMs - tl[i - 1].startMs) / 1000;
    if (pred > dur) { times.push(pred); continue; }
    let bd = 0, bs = barScore(i, pred);
    for (let d = -6; d <= 6; d++) { if (!d) continue; const s = barScore(i, pred + d * 64 / 11025) - Math.abs(d) * on.strong * 0.04; if (s > bs) { bs = s; bd = d; } }
    times.push(pred + bd * 64 / 11025);
  }
  // fine-tune each bar on the sharp (not widened) attack curve, within ±23 ms
  const sharp = (bi, t0) => { let s = 0; for (const [d, w] of barBeats[bi]) { const f = on.frame(t0 + k * d); if (f >= 0 && f < N) s += w * on.smooth[f]; } return s; };
  const fine = times.map((t0, i) => {
    if (t0 > dur) return t0;
    let bd = 0, bs = sharp(i, t0);
    for (let d = -4; d <= 4; d++) { if (!d) continue; const s = sharp(i, t0 + d * 64 / 11025); if (s > bs) { bs = s; bd = d; } }
    return t0 + bd * 64 / 11025;
  });
  return { times: fine.filter(x => x < dur), tempoRatio: k, fit: best.s };
}

/* Sharpen bar starts found by pitch (accurate to a frame, 50 ms or so) on the note attacks: each bar moves to where
   its beats line up best with attacks within ±75 ms, if the attacks there are clear (bowed or sung notes often
   have none, and then the pitch timing is kept). A bar marked doubtful is also tried where its neighbours say it
   should be (the slow start of a bowed note can hide the first bar from the pitch matching); the place with the
   clearer attacks wins. tl: the bars of times, in playing order. */
function refineOnOnsets(on, tl, times, dur, doubt = []) {
  const step = 64 / 11025, out = times.slice();
  const tabLen = i => (tl[i].endMs - tl[i].startMs) / 1000;
  // the bar's length in the recording compared with the tab (its local tempo)
  const ratioAt = i => {
    if (i + 1 < times.length && !doubt[i + 1]) return (times[i + 1] - times[i]) / tabLen(i);
    if (i > 0) return (times[i] - times[i - 1]) / tabLen(i - 1);
    return 1;
  };
  const best = (t0, i, k) => {
    const n = Math.max(1, S.score.masterBars[tl[i].index]?.timeSignatureNumerator || 4), L = tabLen(i);
    const sc = t => { let s = 0; for (let j = 0; j < n; j++) { const f = on.frame(t + k * L * j / n); if (f >= 0 && f < on.n) s += (j ? 1 : 1.6) * on.smooth[f]; } return s; };
    const at0 = sc(t0); let bs = at0, bd = 0;
    for (let d = -13; d <= 13; d++) { if (!d) continue; const v = sc(t0 + d * step) - Math.abs(d) * on.strong * 0.01; if (v > bs) { bs = v; bd = d; } }
    const clear = bd && bs > on.strong * 0.6 && bs > at0 * 1.15;
    return { t: clear ? t0 + bd * step : t0, s: bs, clear: bs > on.strong * 0.6 };
  };
  for (let i = 0; i < times.length; i++) {
    if (times[i] > dur) continue;
    const k = Math.max(0.5, Math.min(2, ratioAt(i) || 1));
    let r = best(times[i], i, k);
    // the first bar is always checked too: the walk may start anywhere, and a slow first note can make it start late
    if (doubt[i] || i === 0) {
      // where the neighbours put it: from the bar after (going back by this bar's length, at the tempo of the bars
      // after it), or from the bar before
      const nb = i + 1 < times.length && (!doubt[i + 1] || i === 0) ? times[i + 1] - tabLen(i) * (i + 2 < times.length ? (times[i + 2] - times[i + 1]) / tabLen(i + 1) : k)
        : i > 0 ? out[i - 1] + tabLen(i - 1) * k : null;
      if (nb != null && Math.abs(nb - times[i]) > 0.06) {
        const r2 = best(nb, i, k);
        if (r2.s > r.s * 1.1 || (!r.clear && (i === 0 || i === times.length - 1))) r = r2;
      }
    }
    out[i] = r.t;
  }
  return out;
}
/* Auto-sync: find the bars of tl (from bar fromBar on) in the recording, by pitch, sharpened on the attacks; falls
   back to the attacks alone for drum parts. opts: after, anchor, fromBar, fromTime (see alignByPitch), rc (reuse).
   Returns { times, doubt, ratio, mean, how, rc }. */
/* A bar that lasts much longer or shorter than the bars around it (against the tab) was probably misplaced, even when
   its notes seemed to match: both of its markers are marked to check. */
function tempoJumps(times, tl, doubt) {
  const out = times.map((_, i) => !!doubt[i]), r = [];
  for (let i = 0; i + 1 < times.length; i++) { const s = tl[i] ? tl[i].endMs - tl[i].startMs : 0; r.push(s > 0 ? (times[i + 1] - times[i]) * 1000 / s : null); }
  r.forEach((x, i) => {
    if (x == null) return;
    const nb = [];
    for (let j = Math.max(0, i - 4); j <= Math.min(r.length - 1, i + 4); j++) if (j !== i && r[j] != null) nb.push(r[j]);
    if (nb.length < 2) return;
    nb.sort((a, b) => a - b);
    if (Math.abs(x / nb[nb.length >> 1] - 1) > 0.18) out[i] = out[i + 1] = true;
  });
  return out;
}
function autoSyncAll(wave, on, tl, opts = {}) {
  const from = opts.fromBar || 0;
  const p = alignByPitch(wave.data, wave.sr, tl, wave.dur, opts);
  if (p) {
    const sub = tl.slice(from);
    const times = refineOnOnsets(on, sub, p.times, wave.dur, tempoJumps(p.times, sub, p.doubt));
    return { times, doubt: tempoJumps(times, sub, p.doubt), ratio: p.ratio, mean: p.mean, how: 'pitch', rc: p.rc };
  }
  // no notes to follow (drums): the attacks, at one steady tempo
  const sub = from ? tl.slice(from).map(b => ({ ...b, startMs: b.startMs - tl[from].startMs, endMs: b.endMs - tl[from].startMs })) : tl;
  const r = autoSyncBars(on, sub, wave.dur, opts.fromTime ?? opts.anchor ?? null, opts.after ?? null);
  return { times: r.times, doubt: r.times.map(() => false), ratio: r.tempoRatio, mean: null, how: 'beat' };
}

/* Repeats a recording may play only once (a cover or a radio edit often skips them). Only plain repeats without
   1st / 2nd endings. Returns [{ end (index of the bar with the repeat sign), start, count }]. */
function plainRepeats() {
  const mbs = S.score?.masterBars || [], out = [];
  const orig = repeatCounts();
  for (let i = 0; i < mbs.length; i++) {
    if (!mbs[i].isRepeatEnd || (orig[i] || 2) < 2) continue;
    let st = i; while (st > 0 && !mbs[st].isRepeatStart) st--;
    let alt = false; for (let k = st; k <= Math.min(mbs.length - 1, i + 1); k++) if (mbs[k].alternateEndings) alt = true;
    if (!alt) out.push({ end: i, start: st, count: orig[i] || 2 });
  }
  return out;
}
/* The tab's own repeat counts (before any are skipped for a recording). */
function repeatCounts() {
  if (S.repeatOrig?.score !== S.score) S.repeatOrig = { score: S.score, counts: S.score.masterBars.map(m => m.repeatCount) };
  return S.repeatOrig.counts;
}
/* Play the repeats ending at these bars only once (skips = bar indices); [] plays every repeat as written. */
function applyRepeatSkips(skips = []) {
  if (!S.score) return;
  const orig = repeatCounts(), set = new Set(skips);
  S.score.masterBars.forEach((m, i) => { m.repeatCount = set.has(i) && orig[i] >= 2 ? 1 : orig[i]; });
  S.tlCache = null; S.beatMap = null;
}
/* Which repeats this recording seems to skip: each one is tried played once, and kept that way if the notes then
   match clearly better. Returns the skips (bar indices). */
function detectRepeatSkips(wave, on, opts, current = []) {
  const reps = plainRepeats().slice(0, 6); if (!reps.length) return current;
  let skips = [...current];
  applyRepeatSkips(skips);
  let base = autoSyncAll(wave, on, playbackTimeline(), opts);
  if (base.mean == null) return current;
  for (const r of reps) {
    const trial = skips.includes(r.end) ? skips.filter(x => x !== r.end) : [...skips, r.end];
    applyRepeatSkips(trial);
    const t = autoSyncAll(wave, on, playbackTimeline(), { ...opts, rc: base.rc });
    if (t.mean != null && t.mean < base.mean * 0.92) { skips = trial; base = t; }
  }
  applyRepeatSkips(skips);
  return skips;
}

async function openSync() {
  if (S.kind === 'pdf') { Pdf.openSetup(); return; }
  const rec = S.song; if (!rec) return;
  const a = await DB.getAudio(audioKey(rec)).catch(() => null);
  if (!a) { pickRecording(false); return; }
  if (S.playing) S.api.pause();
  // repeats this recording plays only once (step 2); the bar order follows them
  let skips = [...(rec.sync?.skips || [])], skipsByHand = false; // set by hand: Auto-sync keeps it
  applyRepeatSkips(skips);
  let order;
  const readOrder = () => {
    try { order = playbackTimeline(); } catch (e) { console.warn(e); order = S.score.masterBars.map((m, i) => ({ index: i, occ: 0, startMs: 0, endMs: 0 })); }
  };
  readOrder();
  const url = URL.createObjectURL(new Blob([a.data], { type: a.type }));
  const audio = new Audio(url);
  let taps = (rec.sync?.points || []).map(p => p.millisecondOffset / 1000);
  let doubt = taps.map(() => false);  // bars auto-sync isn't sure about (orange), to check in step 3
  let fit = rec.sync?.fit !== false;
  let introEnd = rec.sync?.introEnd ?? null; // "Song starts after here": auto-sync skips the recording before it
  let moved = null;    // the marker dragged last: "Re-sync after bar N" follows on from it
  let checking = -1;   // the doubtful bar being checked
  let rc = null;       // the recording's pitch analysis, kept for re-syncs

  /* ---- undo / redo (Ctrl+Z / Ctrl+Y) of everything in this window ---- */
  const undoSt = [], redoSt = [];
  const snap = () => JSON.stringify({ taps, doubt, introEnd, skips });
  const remember = () => { undoSt.push(snap()); if (undoSt.length > 100) undoSt.shift(); redoSt.length = 0; syncUndo(); };
  const restore = str => {
    const o = JSON.parse(str);
    const reorder = JSON.stringify(o.skips) !== JSON.stringify(skips);
    taps = o.taps; doubt = o.doubt; introEnd = o.introEnd; skips = o.skips;
    if (reorder) { applyRepeatSkips(skips); readOrder(); }
    moved = null; checking = -1; syncIntroBtn(); refresh();
  };
  const undo = (redo = false) => {
    const from = redo ? redoSt : undoSt, to = redo ? undoSt : redoSt;
    if (!from.length) { toast(redo ? 'Nothing to redo' : 'Nothing to undo'); return; }
    to.push(snap()); restore(from.pop()); syncUndo();
  };
  const undoBtn = h('button', { class: 'btn', onclick: () => undo(), title: 'Undo (Ctrl+Z)' }, '↶ Undo');
  const redoBtn = h('button', { class: 'btn', onclick: () => undo(true), title: 'Redo (Ctrl+Y)' }, '↷ Redo');
  const syncUndo = () => { undoBtn.disabled = !undoSt.length; redoBtn.disabled = !redoSt.length; };

  const tapBtn = h('button', { class: 'tap-btn' });
  const status = h('div', { class: 'sync-status' });
  const list = h('div', { class: 'tap-list' });
  const tlabel = h('span', { class: 'time' }, '0:00.00');
  const playBtn = h('button', { class: 'btn primary' }, '▶ Play');
  const rate = h('select', { class: 'btn', title: 'Slow the recording down while you tap or check' },
    h('option', { value: 1 }, '100%'), h('option', { value: 0.75 }, '75%'), h('option', { value: 0.5 }, '50%'));
  const ovC = h('canvas', { class: 'wave overview', title: 'Whole recording: click to jump there' });
  const dC = h('canvas', { class: 'wave detail', title: 'Click to move the playhead · drag a marker to move it · scroll to zoom' });
  const waveMsg = h('div', { class: 'wave-msg' }, 'Reading the recording…');
  const fitBox = h('input', { type: 'checkbox' }); fitBox.checked = fit;
  fitBox.onchange = () => { fit = fitBox.checked; };
  const snapBox = h('input', { type: 'checkbox' }); snapBox.checked = Prefs.get('syncSnap', true);
  snapBox.onchange = () => Prefs.set('syncSnap', snapBox.checked);
  const clickBox = h('input', { type: 'checkbox' }); clickBox.checked = Prefs.get('syncClick', true);
  clickBox.onchange = () => Prefs.set('syncClick', clickBox.checked);
  let onsets = null; // note attacks in the recording, once it has been read

  const barOf = k => order[k] ? `bar ${order[k].index + 1}${order[k].occ ? ` (repeat ${order[k].occ + 1})` : ''}` : '';
  const nextLabel = () => taps.length >= order.length ? 'All bars tapped' : `Next: ${barOf(taps.length)}`;
  const autoNote = h('span', { class: 'small muted' });
  const checkNote = h('p', { class: 'small set-note' });
  const checkBtn = h('button', { class: 'btn', title: 'Play the next orange bar (N)' }, 'Check next ▸');
  const okBtn = h('button', { class: 'btn', title: 'The bar being checked is right: it stops being orange (Enter)' }, '✓ It’s right');
  const resyncBtn = h('button', { class: 'btn', title: 'After moving a marker: find the bars after it again, following on from where you put it' });
  const repeatsRow = h('div', { class: 'sync-repeats' });
  const refresh = () => {
    if (doubt.length !== taps.length) doubt = taps.map((_, i) => !!doubt[i]);
    tapBtn.innerHTML = '';
    tapBtn.append(taps.length ? 'TAP' : 'TAP on beat 1 of bar 1', h('small', {}, `T key or click · ${nextLabel()}`));
    status.innerHTML = '';
    status.append(h('span', {}, `${taps.length} of ${order.length} bars marked`),
      h('span', {}, taps.length ? `Bar 1 starts at ${fmtTimeFine(taps[0])}` : 'Not synced yet'));
    list.textContent = taps.length ? taps.map((t, k) => `${doubt[k] ? '?' : ' '} bar ${String(order[k]?.index + 1).padStart(3)}${order[k]?.occ ? '*' : ' '}  ${fmtTimeFine(t)}`).join('\n') : 'Taps will appear here.';
    list.scrollTop = list.scrollHeight;
    // step 3
    const nd = doubt.filter(Boolean).length;
    checkNote.textContent = !taps.length ? 'After auto-sync, play it: a click sounds on every bar marker, so you can hear if they line up.'
      : nd ? `${nd} bar${nd === 1 ? '' : 's'} to check, marked orange. Check next plays from just before it. If a marker is off, drag it to where the bar starts, then Re-sync the bars after it.`
        : 'Nothing flagged ✓ Play it once from bar 1 to be sure: a click sounds on every bar marker. If one is off, drag it to where the bar starts, then Re-sync the bars after it.';
    checkBtn.disabled = !taps.length;
    checkBtn.textContent = nd || !taps.length ? 'Check next ▸' : '▶ Play from bar 1';
    checkBtn.title = nd ? 'Play the next orange bar (N)' : 'Play from just before bar 1 (N)';
    okBtn.hidden = !nd;
    okBtn.disabled = !(checking >= 0 && doubt[checking]);
    resyncBtn.disabled = moved == null || moved >= taps.length - 1 || !onsets;
    resyncBtn.textContent = moved != null ? `Re-sync after ${barOf(moved)}` : 'Re-sync after a moved bar';
    renderRepeats();
  };
  const renderRepeats = () => {
    const reps = plainRepeats();
    repeatsRow.hidden = !reps.length;
    repeatsRow.replaceChildren(...reps.map(r => {
      const sel = h('select', { class: 'btn', 'aria-label': `Bars ${r.start + 1}–${r.end + 1}` },
        h('option', { value: 'all' }, r.count === 2 ? 'twice, as written' : `${r.count} times, as written`), h('option', { value: 'once' }, 'only once'));
      sel.value = skips.includes(r.end) ? 'once' : 'all';
      sel.onchange = () => { skipsByHand = true; setSkip(r.end, sel.value === 'once'); };
      return h('label', { class: 'small' }, `The recording plays bars ${r.start + 1}–${r.end + 1} `, sel);
    }));
  };
  // a repeat played once (or as written again): the bar order changes, so markers from there on are cleared
  const setSkip = (end, once) => {
    remember();
    const before = order.map(o => `${o.index}/${o.occ}`);
    skips = once ? [...new Set([...skips, end])] : skips.filter(x => x !== end);
    applyRepeatSkips(skips); readOrder();
    let k = 0; while (k < before.length && k < order.length && before[k] === `${order[k].index}/${order[k].occ}`) k++;
    if (taps.length > k) { taps = taps.slice(0, k); doubt = doubt.slice(0, k); toast(`The bar order changed, so the markers from ${barOf(k) || 'there'} on were cleared. Press Auto-sync.`); }
    moved = null; refresh();
  };
  const tap = () => {
    if (audio.paused) { toast('Press Play first, then tap along.'); return; }
    const now = audio.currentTime;
    remember();
    // If you rewound, the new tap replaces every tap at or after this point, so taps always run forwards.
    let dropped = 0;
    // (a tap within 0.3 s of an earlier one counts as re-tapping that same beat)
    while (taps.length && taps[taps.length - 1] >= now - 0.3) { taps.pop(); dropped++; }
    if (taps.length >= order.length) return;
    let t = snapBox.checked && onsets ? snapToOnset(onsets, now) : now;
    if (taps.length && t <= taps[taps.length - 1] + 0.05) t = now;
    taps.push(t); doubt.length = taps.length; doubt[taps.length - 1] = false;
    if (dropped) toast(`Re-tapping from bar ${order[taps.length - 1].index + 1}: replaced ${dropped} later tap${dropped === 1 ? '' : 's'}`);
    tapBtn.classList.add('flash'); setTimeout(() => tapBtn.classList.remove('flash'), 90);
    refresh();
  };
  const bar1Here = () => {
    remember();
    const t = snapBox.checked && onsets ? snapToOnset(onsets, audio.currentTime) : audio.currentTime;
    if (!taps.length) taps = [t];
    else { const d = t - taps[0]; taps = taps.map(x => Math.max(0, x + d)); }
    doubt[0] = false; refresh();
  };
  const introBtn = h('button', { class: 'btn' });
  const syncIntroBtn = () => {
    introBtn.textContent = introEnd == null ? 'Song starts after here' : `Intro until ${fmtTimeFine(introEnd)} ✕`;
    introBtn.classList.toggle('on', introEnd != null);
    introBtn.title = introEnd == null ? 'The recording has an intro that isn’t in the tab? Click where the song starts and press this (I). Auto-sync then looks for bar 1 only after it.'
      : 'Auto-sync looks for bar 1 after this time. Click to remove it; press I to set it again at the playhead.';
  };
  const setIntro = t => {
    if (t != null && t < 0.3) { toast('First click the waveform where the song starts (after the intro), then press this.'); return; }
    remember();
    introEnd = t == null ? null : Math.max(0, t); syncIntroBtn();
    // markers in the intro belong to a wrong guess: drop them so auto-sync starts fresh
    if (introEnd != null && taps.length && taps[0] < introEnd - 0.5) { taps = []; doubt = []; toast('Intro marked: the bar markers before it were removed. Press Auto-sync.'); }
    refresh();
  };
  introBtn.onclick = () => setIntro(introEnd == null ? audio.currentTime : null);
  syncIntroBtn();
  const busy = (btn, label, fn) => {
    if (!onsets) { toast(wave ? 'Still reading the recording…' : 'This recording could not be read, so auto-sync is not possible.', !wave); return; }
    const was = btn.textContent; btn.disabled = true; btn.textContent = label;
    setTimeout(() => {
      try { fn(); } catch (e) { console.error(e); toast('Auto-sync failed: ' + e.message, true); }
      btn.disabled = false; btn.textContent = was; refresh();
    }, 30);
  };
  const autoSync = () => busy(autoBtn, 'Listening…', () => {
    const anchor = taps.length && (introEnd == null || taps[0] >= introEnd - 0.5) ? taps[0] : null;
    const opts = { anchor, after: introEnd };
    remember();
    // repeats the recording seems to play only once
    const had = skips.join();
    if (plainRepeats().length && !skipsByHand) { skips = detectRepeatSkips(wave, onsets, opts, skips); readOrder(); }
    const r = autoSyncAll(wave, onsets, order, { ...opts, rc });
    if (r.rc) rc = r.rc;
    taps = r.times.slice(0, order.length).filter(t => t < wave.dur); doubt = r.doubt.slice(0, taps.length);
    moved = null; checking = -1;
    view.start = Math.max(0, taps[0] - 1);
    const bpm = Math.round((S.score.tempo || 120) / (r.ratio || 1)), nd = doubt.filter(Boolean).length;
    const skipped = skips.join() !== had ? ` It seems to play ${plainRepeats().filter(x => skips.includes(x.end)).map(x => `bars ${x.start + 1}–${x.end + 1}`).join(' and ')} only once (change it under step 2).` : '';
    autoNote.textContent = `Found ${taps.length} bars from ${fmtTimeFine(taps[0])}, about ${bpm} BPM` + (r.how === 'beat' ? ', from the beat (no notes to follow).' : '.');
    toast(`Placed ${taps.length} bar markers, bar 1 at ${fmtTimeFine(taps[0])}.` + skipped + (nd ? ` ${nd} to check (orange): step 3.` : ' Play it to check.') +
      (anchor != null || introEnd != null ? '' : ' Wrong start? Mark the intro in step 1 and auto-sync again.'));
  });
  const autoBtn = h('button', { class: 'btn primary', onclick: autoSync, title: 'Find every bar in the recording by its notes (A)' }, 'Auto-sync');
  // re-sync: the bars after the moved marker, following on from where it is now
  resyncBtn.onclick = () => busy(resyncBtn, 'Listening…', () => {
    const k = moved; if (k == null) return;
    remember();
    const r = autoSyncAll(wave, onsets, order, { fromBar: k, fromTime: taps[k], rc });
    if (r.rc) rc = r.rc;
    const rest = r.times.slice(1).filter(t => t < wave.dur && t > taps[k]);
    taps = [...taps.slice(0, k + 1), ...rest].slice(0, order.length);
    // the bar right after yours stays orange: if the moved bar's notes didn't match the tab (a fill, a slip),
    // where it ends is the hardest to find
    doubt = [...doubt.slice(0, k), false, ...r.doubt.slice(1, 1 + rest.length)];
    if (rest.length) doubt[k + 1] = true;
    checking = k;
    toast(`Found the ${rest.length} bars after ${barOf(k)} again, following on from your marker.` + (rest.length ? ` Check ${barOf(k + 1)} (orange): press N.` : ''));
    moved = null;
  });
  // step 3: play from just before the next orange bar
  const checkNext = () => {
    const n = taps.length; if (!n) return;
    if (!doubt.some(Boolean)) { // nothing to check: play it from bar 1
      checking = -1; view.start = Math.max(0, taps[0] - 1);
      audio.currentTime = Math.max(0, taps[0] - 1);
      if (audio.paused) { audio.playbackRate = +rate.value; audio.play(); }
      refresh(); return;
    }
    let k = checking; do k = (k + 1) % n; while (!doubt[k]);
    checking = k;
    view.len = Math.max(view.len, 6); view.start = Math.max(0, taps[k] - view.len * 0.3);
    audio.currentTime = Math.max(0, taps[k] - 1.5);
    if (audio.paused) { audio.playbackRate = +rate.value; audio.play(); }
    refresh();
  };
  const itsRight = () => { if (checking < 0 || !doubt[checking]) return; remember(); doubt[checking] = false; refresh(); if (doubt.some(Boolean)) checkNext(); else { audio.pause(); toast('All bars checked.'); } };
  checkBtn.onclick = checkNext; okBtn.onclick = itsRight;
  tapBtn.addEventListener('mousedown', e => { e.preventDefault(); tap(); });
  playBtn.onclick = () => { if (audio.paused) { audio.playbackRate = +rate.value; audio.play(); } else audio.pause(); };
  audio.onplay = () => { playBtn.textContent = '❚❚ Pause'; };
  audio.onpause = () => { playBtn.textContent = '▶ Play'; };
  rate.onchange = () => { audio.playbackRate = +rate.value; };
  const shift = ms => { remember(); taps = taps.map(t => Math.max(0, t + ms / 1000)); refresh(); };

  /* ---- waveform ---- */
  let wave = null, drag = -1, raf = 0;
  const view = { start: 0, len: 8 };
  (async () => {
    try {
      const ctx = new OfflineAudioContext(1, 1, 11025);
      const buf = await ctx.decodeAudioData(a.data.slice(0));
      const n = buf.length, ch = buf.numberOfChannels, data = new Float32Array(n);
      for (let c = 0; c < ch; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) data[i] += d[i] / ch; }
      const B = 900, peaks = new Float32Array(B), per = n / B;
      let max = 0;
      for (let b = 0; b < B; b++) {
        let m = 0; const s1 = Math.min(n, Math.floor((b + 1) * per));
        for (let i = Math.floor(b * per); i < s1; i++) { const v = data[i] < 0 ? -data[i] : data[i]; if (v > m) m = v; }
        peaks[b] = m; if (m > max) max = m;
      }
      wave = { data, sr: buf.sampleRate, dur: buf.duration, peaks, max: max || 1 };
      waveMsg.hidden = true;
      setTimeout(() => { try { onsets = onsetEnvelope(data, buf.sampleRate); refresh(); } catch (e) { console.warn(e); } }, 0);
      if (taps.length) view.start = Math.max(0, taps[0] - 2);
    } catch (e) {
      console.warn(e);
      waveMsg.textContent = 'This recording’s waveform can’t be drawn, but tapping still works.';
    }
  })();
  const cssVar = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const fitCanvas = c => {
    const dpr = devicePixelRatio || 1, w = c.clientWidth, hh = c.clientHeight;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(hh * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(hh * dpr); }
    const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, hh);
    return [g, w, hh];
  };
  const ORANGE = '#f59e0b', GREEN = '#22c55e';
  const draw = () => {
    if (!wave || !ovC.isConnected) return;
    const ink = cssVar('--muted'), acc = '#3b82f6', head = '#ef4444', now = audio.currentTime;
    // overview: whole recording, current window shaded
    let [g, w, hh] = fitCanvas(ovC);
    g.fillStyle = ink;
    for (let x = 0; x < w; x++) { const v = wave.peaks[Math.floor(x / w * wave.peaks.length)] / wave.max * (hh / 2 - 2); g.fillRect(x, hh / 2 - v, 1, Math.max(1, 2 * v)); }
    const introShade = 'rgba(128,128,128,.32)';
    if (introEnd != null) { g.fillStyle = introShade; g.fillRect(0, 0, introEnd / wave.dur * w, hh); }
    g.fillStyle = 'rgba(59,130,246,.22)'; g.fillRect(view.start / wave.dur * w, 0, Math.max(2, view.len / wave.dur * w), hh);
    taps.forEach((t, i) => { g.fillStyle = doubt[i] ? ORANGE : acc; g.fillRect(t / wave.dur * w, 0, doubt[i] ? 2 : 1, hh); });
    g.fillStyle = head; g.fillRect(now / wave.dur * w - 1, 0, 2, hh);
    // detail: zoomed window with draggable markers
    [g, w, hh] = fitCanvas(dC);
    const sr = wave.sr, D = wave.data, k = (hh / 2 - 4) / wave.max;
    g.fillStyle = ink;
    for (let x = 0; x < w; x++) {
      const s0 = Math.max(0, Math.floor((view.start + x / w * view.len) * sr)), s1 = Math.min(D.length, Math.floor((view.start + (x + 1) / w * view.len) * sr));
      let mn = 0, mx = 0; for (let i = s0; i < s1; i++) { const v = D[i]; if (v < mn) mn = v; else if (v > mx) mx = v; }
      g.fillRect(x, hh / 2 - mx * k, 1, Math.max(1, (mx - mn) * k));
    }
    g.fillStyle = cssVar('--line');
    for (let s = Math.ceil(view.start); s < view.start + view.len; s++) g.fillRect((s - view.start) / view.len * w, hh - 6, 1, 6);
    g.font = 'bold 10px Segoe UI, sans-serif';
    if (introEnd != null && introEnd > view.start) {
      const x = Math.min(w, (introEnd - view.start) / view.len * w);
      g.fillStyle = introShade; g.fillRect(0, 0, x, hh);
      g.fillStyle = ink; g.fillText('intro', Math.max(4, x - 34), hh - 10);
    }
    taps.forEach((t, i) => {
      if (t < view.start || t > view.start + view.len) return;
      const x = (t - view.start) / view.len * w;
      g.fillStyle = i === drag ? GREEN : doubt[i] ? ORANGE : acc;
      g.fillRect(x - 1, 0, i === 0 || i === checking ? 3 : 2, hh);
      g.fillText(String(order[i] ? order[i].index + 1 : i + 1) + (doubt[i] ? ' ?' : ''), x + 4, 11);
    });
    g.fillStyle = head; g.fillRect((now - view.start) / view.len * w - 1, 0, 2, hh);
  };
  // "Click on bar markers": a high click on every marker while the recording plays
  const clicker = makeClicker();
  let clickedTo = null;
  const clicks = () => {
    if (audio.paused || !clickBox.checked || !taps.length) { clickedTo = null; return; }
    const c = clicker.ensure(), now = audio.currentTime, ahead = 0.12;
    if (clickedTo == null || now < clickedTo - ahead - 0.05 || now > clickedTo + 0.5) clickedTo = now; // started or jumped
    for (const m of taps) if (m > clickedTo && m <= now + ahead) clicker.blip(c.currentTime + Math.max(0, (m - now) / audio.playbackRate), false, 1760, 0.35);
    clickedTo = Math.max(clickedTo, now + ahead);
  };
  const frame = () => {
    tlabel.textContent = fmtTimeFine(audio.currentTime);
    clicks();
    if (wave && !audio.paused && drag < 0) {
      const t = audio.currentTime;
      if (t > view.start + view.len * 0.9 || t < view.start) view.start = Math.max(0, t - view.len * 0.1);
    }
    draw();
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
  ovC.addEventListener('mousedown', ev => {
    if (!wave) return;
    const r = ovC.getBoundingClientRect(), t = (ev.clientX - r.left) / r.width * wave.dur;
    view.start = clamp(t - view.len / 2, 0, Math.max(0, wave.dur - view.len));
    audio.currentTime = clamp(t, 0, wave.dur);
  });
  dC.addEventListener('mousedown', ev => {
    if (!wave) return;
    ev.preventDefault();
    const r = dC.getBoundingClientRect(), x = ev.clientX - r.left, t = view.start + x / r.width * view.len;
    let best = -1, bd = 7;
    taps.forEach((tt, i) => { const d = Math.abs((tt - view.start) / view.len * r.width - x); if (d < bd) { bd = d; best = i; } });
    if (best < 0) { audio.currentTime = clamp(t, 0, wave.dur); return; }
    remember();
    drag = best;
    const move = e2 => {
      const t2 = view.start + (e2.clientX - r.left) / r.width * view.len;
      const lo = best > 0 ? taps[best - 1] + 0.05 : 0, hi = best < taps.length - 1 ? taps[best + 1] - 0.05 : wave.dur;
      taps[best] = clamp(t2, lo, hi); doubt[best] = false; moved = best; refresh();
    };
    const up = () => { drag = -1; removeEventListener('mousemove', move); removeEventListener('mouseup', up); refresh(); };
    addEventListener('mousemove', move); addEventListener('mouseup', up);
  });
  const zoom = (f, at = 0.5) => {
    if (!wave) return;
    const t = view.start + at * view.len;
    view.len = clamp(view.len * f, 1, 60);
    view.start = clamp(t - at * view.len, 0, Math.max(0, wave.dur - view.len));
    draw();
  };
  dC.addEventListener('wheel', ev => { ev.preventDefault(); const r = dC.getBoundingClientRect(); zoom(ev.deltaY > 0 ? 1.25 : 0.8, (ev.clientX - r.left) / r.width); }, { passive: false });

  const keyHandler = e => {
    if (e.target.tagName === 'INPUT' && e.target.type === 'text') return;
    const key = e.key.toLowerCase(), stop = () => { e.preventDefault(); e.stopPropagation(); };
    if ((e.ctrlKey || e.metaKey) && (key === 'z' || key === 'y')) { stop(); undo(key === 'y' || e.shiftKey); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (key === 't') { stop(); tap(); }
    else if (key === 'b') { stop(); bar1Here(); }
    else if (key === 'i') { stop(); setIntro(audio.currentTime); }
    else if (key === 'a') { stop(); autoSync(); }
    else if (key === 'n') { stop(); checkNext(); }
    else if (e.key === 'Enter' && checking >= 0 && e.target.tagName !== 'BUTTON') { stop(); itsRight(); }
    else if (e.code === 'Space') { stop(); playBtn.click(); }
    else if (e.key === 'Backspace') { stop(); if (taps.length) { remember(); taps.pop(); refresh(); } }
  };
  document.addEventListener('keydown', keyHandler, true);
  Modal.onClose = () => {
    cancelAnimationFrame(raf); document.removeEventListener('keydown', keyHandler, true); audio.pause(); URL.revokeObjectURL(url); clicker.ctx?.close();
    // the repeats as the player uses them: this recording's when it plays, all of them with the synth
    applyRepeatSkips(S.source === 'audio' ? (rec.sync?.skips || []) : []);
  };

  const save = async () => {
    rec.sync = { fit, introEnd, skips, points: taps.map((t, k) => ({ barIndex: order[k].index, barOccurence: order[k].occ, barPosition: 0, millisecondOffset: Math.round(t * 1000) })) };
    saveSong();
    Modal.close();
    await setSource('audio');
    toast(taps.length ? `Synced ${taps.length} bar${taps.length === 1 ? '' : 's'} to the recording. While it plays, , and . move the cursor earlier or later.` : 'Playing the recording from 0:00 at the tab tempo');
  };
  const askRemove = async () => {
    Modal.close();
    if (await confirmBox('Remove recording?', `Remove “${a.name}” from this song? Your notes and any other recordings stay.`, 'Remove')) await removeActiveRecording();
    else openSync();
  };
  const pickFile = replace => { Modal.close(); pickRecording(replace); };
  const step = (n, title, ...kids) => h('div', { class: 'sync-step' }, h('span', { class: 'num' }, String(n)), h('div', {}, h('div', { class: 'st' }, title), ...kids));

  Modal.open([
    h('h3', {}, 'Line up the recording with the tab'),
    h('p', { class: 'small muted' }, `“${a.name}”`),
    // Play and the waveform stay at the top while the steps scroll under them
    h('div', { class: 'sync-head' },
      h('div', { class: 'sync-top' }, playBtn, tlabel, h('span', { class: 'spacer' }), rate),
      h('div', { class: 'wave-wrap' }, ovC, dC, waveMsg,
        h('div', { class: 'wave-tools' },
          h('button', { class: 'btn icon', onclick: () => zoom(1.5), title: 'Zoom out' }, '−'),
          h('button', { class: 'btn icon', onclick: () => zoom(1 / 1.5), title: 'Zoom in' }, '+'),
          h('span', { class: 'muted wave-hint' }, 'Click the waveform to move the playhead; scroll on it to zoom'),
          undoBtn, redoBtn))),
    step(1, 'Where does the song start?',
      h('p', { class: 'small muted set-note' }, 'Skip this if the song starts right away. If the recording has an intro that isn’t in the tab, click where the song starts, then press Song starts after here.'),
      h('div', { class: 'wave-tools' }, introBtn,
        h('button', { class: 'btn', onclick: bar1Here, title: 'Put bar 1 exactly at the red playhead (B); other markers move with it' }, 'Bar 1 starts here'))),
    step(2, 'Auto-sync',
      h('div', { class: 'wave-tools' }, autoBtn, autoNote),
      repeatsRow),
    step(3, 'Check',
      checkNote,
      h('div', { class: 'wave-tools' }, checkBtn, okBtn, resyncBtn,
        h('label', { class: 'fit-row', title: 'A short click plays on every bar marker, so you can hear if they line up' }, clickBox, 'Click on every bar'))),
    h('details', { class: 'sync-fold' },
      h('summary', {}, 'Tap it yourself (T on the first beat of every bar)'),
      h('p', { class: 'small muted set-note' }, 'Press Play and tap T (or the big button) on the first beat of every bar. Rewind and tap again to redo from there.'),
      tapBtn, status,
      h('div', { class: 'nudge' },
        h('span', { class: 'small muted' }, 'Move all markers:'),
        ...[[-100, '−100 ms'], [-10, '−10'], [10, '+10'], [100, '+100 ms']].map(([ms, l]) => h('button', { class: 'btn', onclick: () => shift(ms) }, l)),
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn', onclick: () => { if (taps.length) { remember(); taps.pop(); refresh(); } }, title: 'Backspace' }, 'Undo tap'),
        h('button', { class: 'btn', onclick: () => { remember(); taps = []; doubt = []; moved = null; audio.currentTime = 0; refresh(); } }, 'Start over')),
      list,
      h('label', { class: 'fit-row', title: 'Each tap moves to the nearest note attack within 80 ms' }, snapBox, 'Snap taps to the beat'),
      h('label', { class: 'fit-row' }, fitBox, 'After the last marker, keep its tempo to the end (recommended)')),
    h('div', { class: 'actions' },
      h('button', { class: 'btn danger left', onclick: askRemove }, 'Remove recording'),
      h('button', { class: 'btn', title: 'Swap this recording’s file; its sync starts over', onclick: () => pickFile(true) }, 'Replace file…'),
      h('button', { class: 'btn', title: 'Keep this one and add another recording of the song (e.g. a backing track without bass)', onclick: () => pickFile(false) }, '+ Another recording…'),
      h('button', { class: 'btn', onclick: () => Modal.close() }, 'Cancel'),
      h('button', { class: 'btn primary', onclick: save }, 'Save & use recording')),
  ], true);
  Modal.guard = () => undoSt.length ? 'The markers aren’t saved yet: press Save & use recording, or Cancel to drop them.' : null;
  syncUndo(); refresh();
}

/* Open the file picker for a recording: replace = swap the file of the one in use, otherwise add another. */
function pickRecording(replace) { S.audioReplace = replace; $('#audioInput').click(); }
/* Add picked or dropped recordings one after another; the Sync window opens for the last. A tab song takes several,
   a PDF score one. When replacing the recording in use (S.audioReplace), only the first file is used. */
async function addRecordings(files) {
  const list = S.kind === 'tab' && !S.audioReplace ? files : files.slice(0, 1);
  for (let i = 0; i < list.length; i++) await addRecording(list[i], i === list.length - 1);
}
