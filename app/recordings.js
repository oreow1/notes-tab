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
    m.append(item('Metronome', 'clicks only', !useA, () => Pdf.setSource('click')));
    if (a) m.append(item('Recording', rec.audioName, useA, () => Pdf.setSource('audio')),
      item('Follow…', 'the page follows the recording', false, openSync, 'add'), Pdf.volumeRow());
    else m.append(item('+ Add recording…', null, false, () => pickRecording(false), 'add'));
    return;
  }
  m.append(item('Synth', 'built-in instruments', S.source !== 'audio' && !clickOnly(), () => { if (S.source !== 'synth' || clickOnly()) setSource('synth'); }),
    item('Metronome', 'clicks only, at the tab’s tempo', clickOnly(), () => { if (!clickOnly()) setSource('click'); }));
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

/* Follow the bars through the recording on its note attacks, one after another, at the recording's own slowly
   changing tempo. Each bar is looked for where the bars before it say it should start and, when given, where the
   pitch matching heard it (guide); the place where its beats land on the clearest attacks wins. A band or a drum
   track is followed to within a few ms this way, where the pitch matching alone can be a few tenths of a second off
   (or lost, on a backing track without the tab's part). Where neither place lands on clear attacks (bowed or sung
   notes, a held chord, a slowing down) the guide's time is kept, else the bars before it decide.
   With an attack on every beat, a bar placed a beat early or late lands on attacks just as well, so when the notes
   can be heard (pitch: { sc, rc } from alignByPitch), the bar is also tried a beat either side and the notes decide.
   tl: the bars in playing order; start: where the first one starts; k: the tempo against the tab to begin with.
   Returns { times, weak (per bar: true = no clear attacks there) }. */
function followBars(on, tl, start, k, dur, guide = null, pitch = null, seed = null) {
  const step = 64 / 11025, W = on.wide, clearAt = on.strong * 0.45;
  const tabLen = i => (tl[i].endMs - tl[i].startMs) / 1000;
  const beatsOf = i => { const n = Math.max(1, S.score.masterBars[tl[i].index]?.timeSignatureNumerator || 4); return Array.from({ length: n }, (_, j) => [j / n, j ? 1 : 1.6]); };
  // where the tab's part strikes its notes in the bar (fractions of the bar; the first beat counts more): when its
  // notes are heard, a bar lines up with its own rhythm, which a syncopated note a 16th off the beat can't fake
  const pats = new Map();
  const patternOf = i => {
    const idx = tl[i].index; if (pats.has(idx)) return pats.get(idx);
    const ticks = S.score.masterBars[idx]?.calculateDuration() || 1, at = new Map();
    for (const st of S.score.tracks[S.trackIdx]?.staves || []) {
      if (st.isPercussion) continue;
      for (const v of st.bars[idx]?.voices || []) for (const bt of v.beats) {
        if (bt.isRest || !bt.notes.some(n => !n.isTieDestination)) continue;
        const p = bt.playbackStart / ticks; if (p >= 0 && p < 1) at.set(Math.round(p * 192), p);
      }
    }
    const nb = beatsOf(i).length, ps = [...at.values()].sort((x, y) => x - y);
    const out = ps.length >= 2 ? ps.map(p => [p, p === 0 ? 1.6 : Math.abs(p * nb - Math.round(p * nb)) < 1e-6 ? 1 : 0.7]) : null;
    pats.set(idx, out); return out;
  };
  // how strong the attacks are where the bar's notes (or else its beats) are, if it starts at t0 and lasts r times
  // its tab length
  const barScore = (i, t0, r, env, grid = false) => {
    let s = 0, w = 0;
    for (const [p, wt] of (!grid && pitch && patternOf(i)) || beatsOf(i)) { const f = on.frame(t0 + r * tabLen(i) * p); if (f >= 0 && f < on.n) s += wt * env[f]; w += wt; }
    return s / w;
  };
  const look = (i, t, r, span, env, pen, grid = false) => {
    let bt = t, bs = barScore(i, t, r, env, grid);
    for (let d = -span; d <= span; d++) { if (!d) continue; const v = barScore(i, t + d * step, r, env, grid) - Math.abs(d) * pen; if (v > bs) { bs = v; bt = t + d * step; } }
    return { t: bt, s: bs };
  };
  const med = a => { const b = [...a].sort((x, y) => x - y); return b[b.length >> 1]; };
  // how well the notes of this bar and the 3 after it match the recording, if this bar starts at t0 at tempo ratio r
  // (over 4 bars, so only a lasting slip of a beat counts, not one bar whose notes look alike a beat later)
  const notesAt = pitch && ((i, t0, r) => {
    const { sc, rc } = pitch, hop = rc.hop, a = sc.barAt[i], b = i + 4 < sc.barAt.length ? sc.barAt[i + 4] : sc.n;
    let s = 0, c = 0;
    for (let f = Math.ceil(a); f < Math.min(sc.n, b); f++) {
      if (sc.quiet[f]) continue;
      const j = Math.round((t0 + (f - a) * hop * r) / hop); if (j < 0 || j >= rc.n) continue;
      c++; if (rc.quiet[j]) continue;
      let d = 0; for (let q = 0; q < 12; q++) d += sc.ch[f * 12 + q] * rc.ch[j * 12 + q];
      s += d;
    }
    return c >= 8 ? s / c : null; // too few notes (rests) to tell
  });
  // seed: the tempo of the bars just before (a re-sync follows on at the speed they were played)
  const times = [], weak = [], fixed = [], ratios = seed ? [...seed] : [];
  for (let i = 0; i < tl.length; i++) {
    const r = ratios.length ? med(ratios.slice(-4)) : k;
    const pred = i ? times[i - 1] + r * tabLen(i - 1) : start;
    if (pred > dur) break;
    const g = guide && guide[i] != null && isFinite(guide[i]) ? guide[i] : null;
    // [time, handicap, a beat's shift]: the guide has to be clearly better than the tempo's own prediction, which a
    // syncopated note a 16th either side of the beat can otherwise outscore
    const cands = [[pred, 0, false]]; if (g != null && Math.abs(g - pred) > 2 * step) cands.push([g, 0.15, false]);
    const beat = r * tabLen(i) / beatsOf(i).length;
    // a beat either side: only when the notes say so clearly (a riff that repeats every beat can't tell them apart)
    if (notesAt && i) cands.push([pred - beat, 0.5, true], [pred + beat, 0.5, true]);
    let best = null, nvPred;
    for (const [c, less, shift] of cands) {
      const x = look(i, c, r, i < 2 ? 20 : 8, W, on.strong * 0.004); // ±46 ms; the first bars ±115 ms (the start is less sure)
      // attacks (up to 1.5 × a strong one) and, when heard, the notes: they tell the beats of a bar apart, but not
      // places closer than half a beat (there the attacks decide)
      const near = c !== pred && Math.abs(c - pred) < beat / 2;
      const nv = !notesAt ? null : near && nvPred !== undefined ? nvPred : notesAt(i, x.t, r);
      if (c === pred) nvPred = nv;
      x.v = Math.min(1.5, x.s / on.strong) + (nv != null ? 3 * nv : 0) - less; x.shift = shift;
      if (!best || x.v > best.v) best = x;
    }
    let t, isWeak = best.s < clearAt;
    if (!isWeak) t = look(i, best.t, r, 4, on.smooth, 0, true).t; // on the sharp attack curve and the beats, within ±23 ms
    else t = pred; // no clear attack (a rest, a held note): where the tempo says
    if (i && t <= times[i - 1] + 0.3 * r * tabLen(i - 1)) { t = pred; isWeak = true; } // never run backwards
    // the tempo follows bars that land on clear attacks; a beat's shift corrects where the bar is, not the tempo,
    // and a sudden jump in length is a misplaced bar rather than a tempo change
    const nr = i ? (t - times[i - 1]) / tabLen(i - 1) : 0;
    if (i && !isWeak && !weak[i - 1] && !best.shift && Math.abs(nr / r - 1) < 0.05) ratios.push(nr);
    times.push(t); weak.push(isWeak);
  }
  // one bar a beat short and the next a beat long (or the other way round): that bar was put a beat off, so it goes
  // back between its neighbours (and stays marked to check)
  for (let i = 1; i + 1 < times.length; i++) {
    const a = (times[i] - times[i - 1]) / tabLen(i - 1), b = (times[i + 1] - times[i]) / tabLen(i);
    const around = [];
    for (let j = Math.max(1, i - 5); j <= Math.min(times.length - 1, i + 6); j++) if (j !== i && j !== i + 1) around.push((times[j] - times[j - 1]) / tabLen(j - 1));
    if (around.length < 3) continue;
    const m = med(around);
    if (Math.abs(a / m - 1) > 0.12 && Math.abs(b / m - 1) > 0.12 && (a - m) * (b - m) < 0 && Math.abs((a + b) / 2 / m - 1) < 0.04) {
      times[i] = times[i - 1] + (times[i + 1] - times[i - 1]) * tabLen(i - 1) / (tabLen(i - 1) + tabLen(i));
      weak[i] = fixed[i] = true;
    }
  }
  // a first bar without attacks (a pickup of rests, a soft entry): where the bar after it says
  if (weak[0] && times.length > 1 && !weak[1]) times[0] = Math.max(0, times[1] - (ratios[0] ?? k) * tabLen(0));
  return { times, weak, fixed };
}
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
/* Auto-sync: find the bars of tl (from bar fromBar on) in the recording, by pitch, sharpened on the attacks; falls
   back to the attacks alone for drum parts. opts: after, anchor, fromBar, fromTime (see alignByPitch), rc (reuse),
   how ('notes' or 'beat' to choose what is followed), before (a re-sync: the markers of the bars just before fromBar).
   Returns { times, doubt, ratio, mean, how, rc }. */
function autoSyncAll(wave, on, tl, opts = {}) {
  const from = opts.fromBar || 0, sub = tl.slice(from), at0 = sub[0].startMs;
  const rel = sub.map(b => ({ ...b, startMs: b.startMs - at0, endMs: b.endMs - at0 }));
  const p = alignByPitch(wave.data, wave.sr, tl, wave.dur, opts);
  // a re-sync: how fast the bars before the marker were played (their markers are taken to be right)
  const seed = [], before = opts.before || [];
  for (let j = 0; j < before.length; j++) {
    const b = tl[from - before.length + j], next = j + 1 < before.length ? before[j + 1] : opts.fromTime;
    const len = b ? (b.endMs - b.startMs) / 1000 : 0;
    if (len > 0 && next != null && next > before[j]) seed.push(Math.max(0.5, Math.min(2, (next - before[j]) / len)));
  }
  const seedK = seed.length ? [...seed].sort((x, y) => x - y)[seed.length >> 1] : null;
  // opts.how: 'notes' or 'beat' to choose the method; otherwise the tab's notes are followed unless they aren't
  // really in the recording (a backing track without this part), when its beat is followed
  const lost = opts.how === 'beat' || (opts.how !== 'notes' && p && !p.rig.clear && p.mean > 0.33);
  if (p && !lost) {
    const start = opts.fromTime ?? (p.rig.clear && opts.anchor == null ? p.rig.o : p.times[0]);
    const k = seedK ?? (p.rig.clear ? p.rig.k : p.ratio || 1);
    const f = followBars(on, sub, start, k, wave.dur, p.times, { sc: p.sc, rc: p.rc }, seed.length ? seed : null);
    if (opts.fromTime != null) f.times[0] = opts.fromTime;
    const doubt = tempoJumps(f.times, sub, f.weak.map((w, i) => (w && !!p.doubt[i]) || !!f.fixed[i]));
    return { times: f.times, doubt, ratio: tempoOf(f.times, rel), mean: p.mean, how: 'pitch', rc: p.rc };
  }
  // no notes to follow (drums), or none heard: the beat, found at one steady tempo, then followed bar by bar
  const r = autoSyncBars(on, rel, wave.dur, opts.fromTime ?? opts.anchor ?? null, opts.after ?? null);
  const f = followBars(on, sub, opts.fromTime ?? r.times[0] ?? 0, seedK ?? r.tempoRatio, wave.dur, null, null, seed.length ? seed : null); // a re-sync follows on from the marker
  if (opts.fromTime != null) f.times[0] = opts.fromTime;
  return { times: f.times, doubt: tempoJumps(f.times, sub, f.weak), ratio: tempoOf(f.times, rel), mean: p?.mean ?? null, how: p ? 'backing' : 'beat', rc: p?.rc };
}
/* Copy the bar markers of one recording to another of the same song. Two recordings built on the same track (an
   original and its backing track, a cover played over it) are lined up on their attacks, to the millisecond; two
   performances (the original and a cover, a stem from another mix) by their notes, then each bar is put on the
   target's own attacks, bar by bar along the tab (tl: the bars in playing order, as the source's markers are).
   The two may start at any distance apart (a longer intro, a video's talking first) and play parts differently in
   the middle (a longer break, a part added or left out): each piece of the source is found on its own (chainPieces).
   srcW/dstW: decodeMono()s, srcOn/dstOn: their onsetEnvelope()s, times: the source's markers.
   Returns { times, doubt, seg, how: 'attacks' | 'notes' } or null when the two don't line up; seg (per bar) counts
   up each time the target plays something the source doesn't (or leaves something out) before that bar. */
function transferSync(srcW, srcOn, dstW, dstOn, times, tl) {
  const a = transferByAttacks(srcOn, dstOn, times);
  if (a && a.doubt.filter(Boolean).length <= times.length * 0.25) return { ...a, how: 'attacks' };
  const n = transferByNotes(srcW, dstW, dstOn, times);
  if (!n) return a ? { ...a, how: 'attacks' } : null;
  // the bars followed on the target's attacks at its own tempo, with the copy as the guide, one stretch at a time
  // (where the target plays something else in between, the tempo can't carry over)
  // Bars the target leaves out were squeezed in where it skips them: they stay where the copy put them (to check)
  const len = i => (tl[i].endMs - tl[i].startMs) / 1000;
  const out = [], weak = [], fixed = [], start = [];
  for (let i0 = 0; i0 < n.times.length;) {
    if (n.squeezed[i0]) { out.push(n.times[i0]); weak.push(true); fixed.push(true); start.push(false); i0++; continue; }
    let i1 = i0 + 1; while (i1 < n.times.length && n.seg[i1] === n.seg[i0] && !n.squeezed[i1]) i1++;
    const g = n.times.slice(i0, i1);
    const rs = g.slice(1).map((t, j) => (t - g[j]) / Math.max(0.1, len(i0 + j))).sort((x, y) => x - y);
    const t0 = out.length ? Math.max(g[0], out[out.length - 1] + 0.2) : g[0];
    const f = followBars(dstOn, tl.slice(i0, i1), t0, rs[rs.length >> 1] || 1, dstW.dur, g);
    f.times.forEach((t, j) => { out.push(t); weak.push(f.weak[j]); fixed.push(!!f.fixed[j]); start.push(i0 > 0 && j === 0 && n.seg[i0] !== n.seg[i0 - 1]); });
    if (f.times.length < i1 - i0) break; // the recording ended
    i0 = i1;
  }
  // to check: a quiet bar where the copy found no clear attack either, a bar put back, a sudden change of tempo, and
  // the first bar after something the target plays differently
  const doubt = tempoJumps(out, tl, weak.map((w, i) => (w && n.doubt[i] !== false) || fixed[i] || start[i]));
  return { times: out, doubt, seg: n.seg.slice(0, out.length), how: 'notes' };
}
/* The pieces of the source found in the target, kept where they make one story: in the target's order, at the same
   lag from piece to piece unless the target plays something in between (a longer intro or break, an added part) or
   leaves something out, which costs a little, so a repeated chorus is matched with its own place, not another's.
   pieces: [{ s (a time in the source), cands: [{ d (where it may be in the target), z (how clearly it matched there,
   in standard deviations above the target's average) }] }]; minZ: the least z a place needs to count. Returns the pieces kept: [{ s, d, seg }], in order, seg
   counting up at each change of lag. */
function chainPieces(pieces, minZ) {
  const JUMP = 3, SKIP = 1;
  const lagChange = (x, y) => Math.abs((y.d - x.d) - (y.s - x.s)) > Math.max(1, 0.05 * (y.s - x.s));
  const st = pieces.map(p => p.cands.map(() => null));
  let top = null;
  pieces.forEach((p, pi) => p.cands.forEach((c, ci) => {
    if (c.z < minZ) return;
    let v = c.z, from = null; // a story may start at any piece
    for (let q = Math.max(0, pi - 8); q < pi; q++) pieces[q].cands.forEach((e, ei) => {
      const prev = st[q][ei]; if (!prev) return;
      if (c.d - e.d < 0.25 * (p.s - pieces[q].s)) return; // in the target's order
      const val = prev.v + c.z - (lagChange({ s: pieces[q].s, d: e.d }, { s: p.s, d: c.d }) ? JUMP : 0) - SKIP * (pi - q - 1);
      if (val > v) { v = val; from = [q, ei]; }
    });
    st[pi][ci] = { v, from };
    if (!top || v > top.v) top = { v, at: [pi, ci] };
  }));
  const out = [];
  for (let at = top?.at; at; at = st[at[0]][at[1]].from) out.unshift({ s: pieces[at[0]].s, d: pieces[at[0]].cands[at[1]].d });
  out.forEach((x, i) => { x.seg = i && lagChange(out[i - 1], x) ? out[i - 1].seg + 1 : i ? out[i - 1].seg : 0; });
  // a piece can be placed a little off (a riff that repeats within a second): each one's lag is the middle one of its
  // own and its two neighbours' either side, in the same stretch
  const lags = out.map(x => x.d - x.s);
  out.forEach((x, i) => {
    const near = [];
    for (let j = Math.max(0, i - 2); j <= Math.min(out.length - 1, i + 2); j++) if (out[j].seg === x.seg) near.push(lags[j]);
    near.sort((p, q) => p - q);
    x.d = x.s + near[near.length >> 1];
  });
  return out;
}
/* Where source time t should be in the target, from the chain: between two pieces at the same lag, in proportion;
   where the lag changes between them, either (both are returned: the bar's own match decides); before the first and
   after the last, at the nearest piece's lag and rate. Returns [{ d, r (rate there), seg }]. */
function chainAt(chain, t) {
  let j = 0; while (j < chain.length && chain[j].s <= t) j++;
  const rate = (x, y) => x && y && x.seg === y.seg && y.s > x.s ? clamp((y.d - x.d) / (y.s - x.s), 0.9, 1.1) : null;
  const rateAt = i => rate(chain[i - 1], chain[i]) ?? rate(chain[i], chain[i + 1]) ?? 1;
  const a = chain[j - 1], b = chain[j];
  if (!a) return [{ d: b.d - (b.s - t) * rateAt(0), r: rateAt(0), seg: b.seg }];
  if (!b) return [{ d: a.d + (t - a.s) * rateAt(j - 1), r: rateAt(j - 1), seg: a.seg }];
  if (a.seg === b.seg) { const r = (b.d - a.d) / (b.s - a.s); return [{ d: a.d + (t - a.s) * r, r: clamp(r, 0.9, 1.1), seg: a.seg }]; }
  return [{ d: a.d + (t - a.s) * rateAt(j - 1), r: rateAt(j - 1), seg: a.seg }, { d: b.d - (b.s - t) * rateAt(j), r: rateAt(j), seg: b.seg }];
}
/* Each piece's likely places in the target: its own best few, and its best near each lag (target − source) that many
   pieces agree on, since a piece can match a passage elsewhere as well as its own place (the same chords in an intro,
   a chorus that comes back). vals: per piece { a0 (its first frame), val (its score at each target frame, -1 where
   it can't tell) }; apart: frames between two places; bin: frames of lag that count as one when voting, or 0 for
   only each piece's own best three (two recordings of one track: there a piece's own place stands out). Returns per piece [{ j (target frame), z (standard deviations above the piece's average score) }]. */
function pieceCands(vals, apart, bin) {
  const stats = vals.map(({ val }) => {
    let s = 0, ss = 0, n = 0;
    for (const v of val) if (v > -1) { s += v; ss += v * v; n++; }
    const mean = n ? s / n : 0;
    return { n, mean, sd: Math.sqrt(Math.max(1e-12, n ? ss / n - mean * mean : 0)) };
  });
  const z = (i, j) => (vals[i].val[j] - stats[i].mean) / stats[i].sd;
  const tops = vals.map(({ val }, i) => {
    if (stats[i].n < 10) return [];
    const out = [], order = [...val.keys()].filter(j => val[j] > -1).sort((x, y) => val[y] - val[x]);
    for (const j of order) {
      if (out.length >= 6) break;
      if (!out.some(o => Math.abs(o.j - j) < apart)) out.push({ j, z: z(i, j) });
    }
    return out;
  });
  if (!bin) return tops.map(t => t.slice(0, 3));
  const votes = new Map();
  tops.forEach((t, i) => t.forEach(c => { if (c.z >= 2) { const b = Math.round((c.j - vals[i].a0) / bin); votes.set(b, (votes.get(b) || 0) + c.z); } }));
  const around = b => (votes.get(b - 1) || 0) + (votes.get(b) || 0) + (votes.get(b + 1) || 0), lags = [];
  for (const b of [...votes.keys()].sort((x, y) => around(y) - around(x))) {
    if (lags.length >= 3) break;
    if (!lags.some(l => Math.abs(l - b) < 3)) lags.push(b);
  }
  return vals.map(({ a0, val }, i) => {
    const out = tops[i].slice(0, 4);
    if (stats[i].n < 10) return out;
    for (const b of lags) {
      let bj = -1;
      for (let j = Math.max(0, a0 + Math.round((b - 1.5) * bin)); j <= Math.min(val.length - 1, a0 + Math.round((b + 1.5) * bin)); j++) if (val[j] > -1 && (bj < 0 || val[j] > val[bj])) bj = j;
      if (bj >= 0 && !out.some(o => Math.abs(o.j - bj) < apart / 2)) out.push({ j: bj, z: z(i, bj) });
    }
    return out;
  });
}
function transferByNotes(srcW, dstW, dstOn, times) {
  if (!times.length) return null;
  const hop = 0.1;
  const A = recordingChroma(srcW.data, srcW.sr, hop), B = recordingChroma(dstW.data, dstW.sr, hop);
  // how alike the notes are with the source's frames i (from a to b, every st) heard at o + k * t in the target
  // (in-between target frames blended)
  const like = (a, b, st, o, k) => {
    let s = 0, c = 0;
    for (let i = a; i < b; i += st) {
      if (A.quiet[i]) continue;
      const x = (o + k * i * hop) / hop, j = Math.floor(x), f = x - j;
      if (j < 0 || j + 1 >= B.n || B.quiet[j]) continue;
      let d = 0; for (let q = 0; q < 12; q++) d += A.ch[i * 12 + q] * ((1 - f) * B.ch[j * 12 + q] + f * B.ch[(j + 1) * 12 + q]);
      s += d; c++;
    }
    return c > (b - a) / st / 3 ? s / c : 0;
  };
  // 1. pieces of 12 s of the source, every 6 s, each looked for anywhere in the target, on half-second frames first
  const P = 5, cs = hop * P;
  const coarse = X => {
    const n = Math.floor(X.n / P), ch = new Float32Array(n * 12), quiet = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      let c = 0, s = 0;
      for (let f = i * P; f < i * P + P; f++) if (!X.quiet[f]) { c++; for (let q = 0; q < 12; q++) ch[i * 12 + q] += X.ch[f * 12 + q]; }
      for (let q = 0; q < 12; q++) s += ch[i * 12 + q] ** 2;
      s = Math.sqrt(s);
      if (c < 2 || s < 1e-6) { quiet[i] = 1; ch.fill(0, i * 12, i * 12 + 12); } else for (let q = 0; q < 12; q++) ch[i * 12 + q] /= s;
    }
    return { ch, quiet, n };
  };
  const ca = coarse(A), cb = coarse(B), L = Math.round(12 / cs), vals = [];
  const end = Math.min(srcW.dur - 1, times[times.length - 1] + 6);
  for (let s = Math.max(0, times[0] - 3); s + 6 <= end; s += 6) {
    const a0 = Math.round(s / cs), a1 = Math.min(ca.n, a0 + L), val = new Float32Array(Math.max(0, cb.n - 4)).fill(-1);
    let heard = 0; for (let i = a0; i < a1; i++) if (!ca.quiet[i]) heard++;
    if (heard < L / 3) continue; // a rest: nothing to find
    for (let j = 0; j < val.length; j++) {
      let v = 0, c = 0;
      for (let i = a0; i < a1; i++) {
        const y = j + i - a0; if (y >= cb.n) break;
        if (ca.quiet[i] || cb.quiet[y]) continue;
        let d = 0; for (let q = 0; q < 12; q++) d += ca.ch[i * 12 + q] * cb.ch[y * 12 + q];
        v += d; c++;
      }
      if (c >= heard / 2) val[j] = v / c;
    }
    vals.push({ s, a0, val });
  }
  // each place closely, on the 0.1 s frames: the lag (target − source) within ±0.5 s
  const pieces = pieceCands(vals, Math.round(3 / cs), Math.round(2 / cs)).map((cs_, i) => {
    const { s, a0 } = vals[i], f0 = Math.round(s / hop), f1 = Math.min(A.n, f0 + Math.round(12 / hop));
    return { s: s + 6, cands: cs_.map(({ j, z }) => {
      let bo = (j - a0) * cs, bv = -1;
      for (let o = bo - 0.5; o <= bo + 0.5001; o += 0.05) { const v = like(f0, f1, 1, o, 1); if (v > bv) { bv = v; bo = o; } }
      return { d: s + 6 + bo, z };
    }) };
  });
  const chain = chainPieces(pieces, 1.5); // notes match loosely (a bass line against a whole band)
  // most of the source has to be found in one story (a part left out still leaves most of it): else not the same song,
  // or too different (where two unrelated recordings meet, a few pieces line up by chance, rarely half of them)
  if (chain.length < Math.max(2, pieces.length * 0.6)) return null;
  // 2. each bar: the notes from 3 s before to 5 s after it, lined up within ±0.6 s, following any drift; then put on
  // the target's own attack where there is a clear one
  const out = [], doubt = [], seg = [], squeezed = [];
  let drift = 0, last = -1, lastSeg = null;
  for (const t of times) {
    const a = Math.max(0, Math.round((t - 3) / hop)), b = Math.min(A.n, Math.round((t + 5) / hop));
    let pick = null;
    for (const c of chainAt(chain, t)) {
      if (lastSeg != null && c.seg < lastSeg) continue; // never back to an earlier stretch
      const dr = c.seg === lastSeg ? drift : 0, o = c.d - c.r * t + dr;
      let bv = -1, bd = 0, sum = 0, n = 0;
      for (let d = -0.6; d <= 0.6001; d += 0.025) { const v = like(a, b, 1, o + d, c.r); sum += v; n++; if (v > bv) { bv = v; bd = d; } }
      if (!pick || bv > pick.bv) pick = { c, o, bv, bd, mean: sum / n, dr };
    }
    let sure = pick.bv - pick.mean > 0.03;
    drift = pick.dr + (sure ? 0.5 * pick.bd : 0);
    let d = pick.o + (sure ? pick.bd : 0) + pick.c.r * t;
    const snapped = snapToOnset(dstOn, d);
    if (snapped !== d) d = snapped; else sure = false; // no clear attack where the bar should start
    const squeeze = d <= last + 0.2;
    if (squeeze) { d = last + 0.2; sure = false; }
    if (lastSeg != null && pick.c.seg !== lastSeg) sure = false; // the target plays something else just before
    out.push(d); doubt.push(!sure); seg.push(pick.c.seg); squeezed.push(squeeze); last = d; lastSeg = pick.c.seg;
  }
  return { times: out, doubt, seg, squeezed };
}
function transferByAttacks(src, dst, times) {
  if (!times.length) return null;
  const step = 64 / 11025, C = 8, cs = step * C; // coarse frames: 46 ms
  const coarse = on => { const n = Math.floor(on.n / C), a = new Float32Array(n); for (let i = 0; i < n; i++) { let m = 0; for (let j = 0; j < C; j++) { const v = on.env[i * C + j]; if (v > m) m = v; } a[i] = Math.min(1, m / on.strong); } return a; };
  const sc = coarse(src), dc = coarse(dst);
  // normalized correlation of a stretch of a (from a0, length len) with b from b0
  const ncc = (a, a0, b, b0, len) => {
    let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0, n = 0;
    for (let i = 0; i < len; i++) { const x = a[a0 + i], y = b[b0 + i]; if (x === undefined || y === undefined) continue; sa += x; sb += y; saa += x * x; sbb += y * y; sab += x * y; n++; }
    if (n < len * 0.8) return -1;
    const va = saa - sa * sa / n, vb = sbb - sb * sb / n;
    return va > 1e-9 && vb > 1e-9 ? (sab - sa * sb / n) / Math.sqrt(va * vb) : -1;
  };
  // 1. stretches of 12 s every 8 s, each found anywhere in the target; kept where they make one story (chainPieces)
  const L = Math.round(12 / cs), vals = [];
  for (let s = Math.max(0, times[0] - 4); s <= times[times.length - 1] + 4; s += 8) {
    const a0 = Math.round(s / cs); if (a0 + L > sc.length) break;
    const val = new Float32Array(Math.max(0, dc.length - L + 1));
    for (let b0 = 0; b0 < val.length; b0++) val[b0] = ncc(sc, a0, dc, b0, L);
    vals.push({ s, a0, val });
  }
  const pieces = pieceCands(vals, Math.round(3 / cs), 0).map((cs_, i) => ({
    s: vals[i].s + 6, cands: cs_.filter(c => vals[i].val[c.j] > 0.3).map(({ j, z }) => ({ d: vals[i].s + 6 + (j - vals[i].a0) * cs, z })) }));
  const chain = chainPieces(pieces, 3); // attacks of one track match sharply; of two different ones, only by chance
  if (chain.length < Math.max(2, pieces.length * 0.6)) return null; // (as with the notes)
  // 2. each bar: the attacks from a second before it to three after, lined up within ±0.35 s of where it should be
  const se = src.smooth, de = dst.smooth, span = Math.round(0.35 / step), pre = Math.round(1 / step), len = Math.round(4 / step);
  const out = [], doubt = [], seg = [];
  let drift = 0, last = null, lastSeg = null;
  for (let i = 0; i < times.length; i++) {
    const a0 = src.frame(times[i]) - pre;
    let pick = null;
    for (const c of chainAt(chain, times[i])) {
      if (lastSeg != null && c.seg < lastSeg) continue;
      const dr = c.seg === lastSeg ? drift : 0, pred = c.d + dr, b0 = dst.frame(pred) - pre;
      let best = -1, bl = 0;
      if (a0 >= 0 && a0 + len < src.n) for (let l = -span; l <= span; l++) { const v = ncc(se, a0, de, b0 + l, len) - Math.abs(l) * 0.0004; if (v > best) { best = v; bl = l; } }
      if (!pick || best > pick.best) pick = { c, pred, dr, best, bl };
    }
    let t = pick.pred + pick.bl * step, sure = pick.best > 0.3;
    if (!sure) { t = pick.pred; drift = pick.dr; } else drift = t - pick.c.d;
    if (last != null && t <= last + 0.2) { t = Math.max(pick.pred, last + 0.2); sure = false; }
    if (lastSeg != null && pick.c.seg !== lastSeg) sure = false;
    out.push(t); doubt.push(!sure); seg.push(pick.c.seg); last = t; lastSeg = pick.c.seg;
  }
  return { times: out, doubt, seg };
}
/* A recording's sound as one channel at 11025 Hz, for the analysis: { data, sr, dur }. */
async function decodeMono(bytes) {
  const ctx = new OfflineAudioContext(1, 1, 11025);
  const buf = await ctx.decodeAudioData(bytes.slice(0));
  const n = buf.length, ch = buf.numberOfChannels, data = new Float32Array(n);
  for (let c = 0; c < ch; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) data[i] += d[i] / ch; }
  return { data, sr: buf.sampleRate, dur: buf.duration };
}
/* The recording's overall tempo against the tab (for the BPM shown). */
function tempoOf(times, rel) {
  const n = times.length - 1; if (n < 1) return 1;
  return (times[n] - times[0]) / Math.max(0.1, (rel[n].startMs - rel[0].startMs) / 1000);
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
  Solo.stop();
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
  // what Auto-sync follows (kept with the recording's sync)
  const howSel = h('select', { class: 'btn', 'aria-label': 'What Auto-sync follows', title: 'Automatic follows the tab’s notes, or the beat when they aren’t in the recording (a backing track without this part). Choose one yourself if it picked wrong.' },
    h('option', { value: 'auto' }, 'Follow: automatic'), h('option', { value: 'notes' }, 'Follow: the notes'), h('option', { value: 'beat' }, 'Follow: the beat'));
  howSel.value = ['notes', 'beat'].includes(rec.sync?.method) ? rec.sync.method : 'auto';
  const how = () => howSel.value === 'auto' ? undefined : howSel.value;
  // copy the markers of another recording of this song that is already synced
  const others = (rec.recordings || []).filter(r => r.id !== rec.recId && r.sync?.points?.length);
  const copySel = h('select', { class: 'btn', 'aria-label': 'Recording to copy the markers from' }, ...others.map(r => h('option', { value: r.id }, recLabel(r.name))));
  const copyBtn = h('button', { class: 'btn', title: 'Put this recording’s markers where that recording’s are, found by its sound: any intro length, and parts played differently in the middle are found too' }, 'Copy');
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
    const opts = { anchor, after: introEnd, how: how() };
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
    autoNote.textContent = `Found ${taps.length} bars from ${fmtTimeFine(taps[0])}, about ${bpm} BPM` + (r.how === 'pitch' ? '.'
      : opts.how === 'beat' ? ', following the beat.' : r.how === 'beat' ? ', from the beat (no notes to follow).'
        : ', from the beat: the tab’s notes aren’t clearly in this recording (a backing track without this part?). Wrong? Choose Follow: the notes.');
    toast(`Placed ${taps.length} bar markers, bar 1 at ${fmtTimeFine(taps[0])}.` + skipped + (nd ? ` ${nd} to check (orange): step 3.` : ' Play it to check.') +
      (anchor != null || introEnd != null ? '' : ' Wrong start? Mark the intro in step 1 and auto-sync again.'));
  });
  const autoBtn = h('button', { class: 'btn primary', onclick: autoSync, title: 'Find every bar in the recording by its notes (A)' }, 'Auto-sync');
  const copyFrom = async () => {
    const src = others.find(r => r.id === copySel.value); if (!src) return;
    if (!onsets) { toast(wave ? 'Still reading the recording…' : 'This recording could not be read, so its markers can’t be copied.', !wave); return; }
    const was = copyBtn.textContent, name = recLabel(src.name);
    copyBtn.disabled = autoBtn.disabled = true; copyBtn.textContent = 'Reading…';
    try {
      const sa = await DB.getAudio(src.key);
      if (!sa) throw new Error(`the file of “${name}” is missing`);
      const sw = await decodeMono(sa.data);
      copyBtn.textContent = 'Listening…'; await new Promise(r => setTimeout(r, 30));
      const sOn = onsetEnvelope(sw.data, sw.sr);
      // its markers, along its own bar order (the repeats it plays)
      const sSkips = src.sync.skips || [];
      let sOrder; applyRepeatSkips(sSkips);
      try { sOrder = playbackTimeline(); } finally { applyRepeatSkips(skips); }
      const at = new Map(src.sync.points.map(p => [`${p.barIndex}/${p.barOccurence}`, p.millisecondOffset / 1000]));
      const sTimes = [];
      for (const o of sOrder) { const t = at.get(`${o.index}/${o.occ}`); if (t == null) break; sTimes.push(t); }
      if (sTimes.length < 2) { toast(`“${name}” has too few markers to copy.`, true); return; }
      const r = transferSync(sw, sOn, wave, onsets, sTimes, sOrder.slice(0, sTimes.length));
      if (!r) { toast(`Couldn’t find “${name}” in this recording: they don’t seem to share a part to go by. Use Auto-sync instead.`, true); return; }
      remember();
      // this recording plays the repeats as that one does
      if (skips.join() !== sSkips.join()) { skips = [...sSkips]; skipsByHand = true; applyRepeatSkips(skips); readOrder(); }
      let n = 0; while (n < r.times.length && n < order.length && r.times[n] < wave.dur) n++;
      taps = r.times.slice(0, n); doubt = r.doubt.slice(0, n);
      // that one has fewer markers than this has bars: the rest are found by auto-sync, following on from the last
      let more = 0;
      if (n < order.length && n >= 2 && taps[n - 1] < wave.dur - 2) {
        const k = n - 1, rr = autoSyncAll(wave, onsets, order, { fromBar: k, fromTime: taps[k], before: taps.slice(Math.max(0, k - 4), k), rc, how: how() });
        if (rr.rc) rc = rr.rc;
        const rest = rr.times.slice(1).filter(t => t < wave.dur && t > taps[k]).slice(0, order.length - n);
        taps = [...taps, ...rest]; doubt = [...doubt, ...rr.doubt.slice(1, 1 + rest.length)];
        if (rest.length) doubt[n] = true;
        more = rest.length;
      }
      moved = null; checking = -1;
      view.start = Math.max(0, taps[0] - 1);
      const lag = taps[0] - sTimes[0], parts = r.seg ? r.seg[Math.min(r.seg.length, n) - 1] : 0, nd = doubt.filter(Boolean).length;
      autoNote.textContent = `Copied ${n} markers from “${name}” by its ${r.how === 'attacks' ? 'attacks (the same track)' : 'notes'}: bar 1 at ${fmtTimeFine(taps[0])}` +
        (Math.abs(lag) >= 0.5 ? `, ${Math.abs(lag).toFixed(1)} s ${lag > 0 ? 'later' : 'earlier'} than there` : '') +
        (parts ? `; ${parts === 1 ? 'one place' : `${parts} places`} where this one plays something else (orange)` : '') +
        (more ? `; ${more} more bars found by auto-sync` : '') + '.';
      toast(`Copied the markers from “${name}”.` + (nd ? ` ${nd} to check (orange): step 3.` : ' Play it to check.'));
    } catch (e) { console.error(e); toast('Copying failed: ' + e.message, true); }
    finally { copyBtn.disabled = autoBtn.disabled = false; copyBtn.textContent = was; refresh(); }
  };
  copyBtn.onclick = copyFrom;
  // re-sync: the bars after the moved marker, following on from where it is now
  resyncBtn.onclick = () => busy(resyncBtn, 'Listening…', () => {
    const k = moved; if (k == null) return;
    remember();
    // the bars before the marker set the tempo it follows on at, so one odd bar doesn't throw the rest
    const r = autoSyncAll(wave, onsets, order, { fromBar: k, fromTime: taps[k], before: taps.slice(Math.max(0, k - 4), k), rc, how: how() });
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
      const { data, sr, dur } = await decodeMono(a.data), n = data.length;
      const B = 900, peaks = new Float32Array(B), per = n / B;
      let max = 0;
      for (let b = 0; b < B; b++) {
        let m = 0; const s1 = Math.min(n, Math.floor((b + 1) * per));
        for (let i = Math.floor(b * per); i < s1; i++) { const v = data[i] < 0 ? -data[i] : data[i]; if (v > m) m = v; }
        peaks[b] = m; if (m > max) max = m;
      }
      wave = { data, sr, dur, peaks, max: max || 1 };
      waveMsg.hidden = true;
      setTimeout(() => { try { onsets = onsetEnvelope(data, sr); refresh(); } catch (e) { console.warn(e); } }, 0);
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
    rec.sync = { fit, introEnd, skips, ...(how() ? { method: how() } : {}), points: taps.map((t, k) => ({ barIndex: order[k].index, barOccurence: order[k].occ, barPosition: 0, millisecondOffset: Math.round(t * 1000) })) };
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
      h('div', { class: 'wave-tools' }, autoBtn, howSel, autoNote),
      others.length ? h('div', { class: 'wave-tools' }, h('span', { class: 'small muted' }, 'Or copy the markers from'), copySel, copyBtn) : null,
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
