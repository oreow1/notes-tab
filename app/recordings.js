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
  toast(`Playing with “${recLabel(r.name)}”` + (r.sync?.points?.length ? '' : ' (not synced yet: Sync… to line it up)'));
}
/* The list that opens from the Recording half of the Synth | Recording toggle. */
function toggleRecMenu() {
  const m = $('#recMenu');
  if (!m.hidden) { m.hidden = true; return; }
  renderRecMenu();
  const r = $('#srcAudio').getBoundingClientRect();
  m.style.left = clamp(r.left, 8, innerWidth - 238) + 'px';
  m.style.bottom = (innerHeight - r.top + 6) + 'px';
  m.hidden = false;
}
function renderRecMenu() {
  const m = $('#recMenu'), rec = S.song; m.innerHTML = '';
  if (!rec?.recordings) { m.hidden = true; return; }
  for (const r of rec.recordings) {
    const on = r.id === rec.recId && S.source === 'audio';
    m.append(h('button', { class: on ? 'on' : '', onclick: () => { m.hidden = true; if (!on) selectRecording(r.id); } },
      recLabel(r.name), r.sync?.points?.length ? null : h('small', {}, 'not synced')));
  }
  m.append(h('button', { class: 'add', onclick: () => { m.hidden = true; pickRecording(false); } }, '+ Add recording…'));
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
   anchor: where bar 1 roughly starts (seconds), or null to search the whole recording. */
function autoSyncBars(on, tl, dur, anchor) {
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
  else search(0.92, 1.08, 0.004, 0, Math.max(0.5, Math.min(120, dur - 0.9 * songLen)), step);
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

async function openSync() {
  if (S.kind === 'pdf') { Pdf.openSetup(); return; }
  const rec = S.song; if (!rec) return;
  const a = await DB.getAudio(audioKey(rec)).catch(() => null);
  if (!a) { pickRecording(false); return; }
  if (S.playing) S.api.pause();
  let order;
  try { order = playbackTimeline(); } catch (e) { console.warn(e); order = S.score.masterBars.map((m, i) => ({ index: i, occ: 0 })); }
  const url = URL.createObjectURL(new Blob([a.data], { type: a.type }));
  const audio = new Audio(url);
  let taps = (rec.sync?.points || []).map(p => p.millisecondOffset / 1000);
  let fit = rec.sync?.fit !== false;

  const tapBtn = h('button', { class: 'tap-btn' });
  const status = h('div', { class: 'sync-status' });
  const list = h('div', { class: 'tap-list' });
  const tlabel = h('span', { class: 'time' }, '0:00.00');
  const playBtn = h('button', { class: 'btn primary' }, '▶ Play');
  const rate = h('select', { class: 'btn', title: 'Slow the recording down while you tap' },
    h('option', { value: 1 }, '100%'), h('option', { value: 0.75 }, '75%'), h('option', { value: 0.5 }, '50%'));
  const ovC = h('canvas', { class: 'wave overview', title: 'Whole recording: click to jump there' });
  const dC = h('canvas', { class: 'wave detail', title: 'Click to move the playhead · drag a blue marker to adjust it · scroll to zoom' });
  const waveMsg = h('div', { class: 'wave-msg' }, 'Reading the recording…');
  const fitBox = h('input', { type: 'checkbox' }); fitBox.checked = fit;
  fitBox.onchange = () => { fit = fitBox.checked; };
  const snapBox = h('input', { type: 'checkbox' }); snapBox.checked = Prefs.get('syncSnap', true);
  snapBox.onchange = () => Prefs.set('syncSnap', snapBox.checked);
  const clickBox = h('input', { type: 'checkbox' }); clickBox.checked = Prefs.get('syncClick', true);
  clickBox.onchange = () => Prefs.set('syncClick', clickBox.checked);
  let onsets = null; // note attacks in the recording, once it has been read

  const nextLabel = () => {
    const k = taps.length;
    if (k >= order.length) return 'All bars tapped';
    const o = order[k]; return `Next: bar ${o.index + 1}${o.occ ? ` (repeat ${o.occ + 1})` : ''}`;
  };
  const refresh = () => {
    tapBtn.innerHTML = '';
    tapBtn.append(taps.length ? 'TAP' : 'TAP on beat 1 of bar 1', h('small', {}, `T key or click · ${nextLabel()}`));
    status.innerHTML = '';
    status.append(h('span', {}, `${taps.length} bar${taps.length === 1 ? '' : 's'} tapped`),
      h('span', {}, taps.length ? `Bar 1 starts at ${fmtTimeFine(taps[0])}` : 'Not synced yet'));
    list.textContent = taps.length ? taps.map((t, k) => `bar ${String(order[k]?.index + 1).padStart(3)}${order[k]?.occ ? '*' : ' '}  ${fmtTimeFine(t)}`).join('\n') : 'Taps will appear here.';
    list.scrollTop = list.scrollHeight;
  };
  const tap = () => {
    if (audio.paused) { toast('Press Play first, then tap along.'); return; }
    const now = audio.currentTime;
    // If you rewound, the new tap replaces every tap at or after this point, so taps always run forwards.
    let dropped = 0;
    // (a tap within 0.3 s of an earlier one counts as re-tapping that same beat)
    while (taps.length && taps[taps.length - 1] >= now - 0.3) { taps.pop(); dropped++; }
    if (taps.length >= order.length) return;
    let t = snapBox.checked && onsets ? snapToOnset(onsets, now) : now;
    if (taps.length && t <= taps[taps.length - 1] + 0.05) t = now;
    taps.push(t);
    if (dropped) toast(`Re-tapping from bar ${order[taps.length - 1].index + 1}: replaced ${dropped} later tap${dropped === 1 ? '' : 's'}`);
    tapBtn.classList.add('flash'); setTimeout(() => tapBtn.classList.remove('flash'), 90);
    refresh();
  };
  const bar1Here = () => {
    const t = snapBox.checked && onsets ? snapToOnset(onsets, audio.currentTime) : audio.currentTime;
    if (!taps.length) taps = [t];
    else { const d = t - taps[0]; taps = taps.map(x => Math.max(0, x + d)); }
    refresh();
  };
  const autoSync = () => {
    if (!onsets) { toast(wave ? 'Still reading the recording…' : 'This recording could not be read, so auto-sync is not possible.', !wave); return; }
    let tl;
    try { tl = playbackTimeline(); } catch (e) { toast('Auto-sync needs the bar timing, which this song could not provide.', true); return; }
    const anchor = taps.length ? taps[0] : null;
    autoBtn.disabled = true; autoBtn.textContent = 'Listening…';
    setTimeout(() => {
      try {
        const r = autoSyncBars(onsets, tl, wave.dur, anchor);
        taps = r.times.slice(0, order.length);
        view.start = Math.max(0, taps[0] - 1);
        refresh();
        const bpm = Math.round((S.score.tempo || 120) / r.tempoRatio);
        toast(`Placed ${taps.length} bar markers. Bar 1 at ${fmtTimeFine(taps[0])}, about ${bpm} BPM. Play it to check.` + (anchor == null ? ' If bar 1 is wrong, put the playhead there, press B and auto-sync again.' : ''));
      } catch (e) { console.error(e); toast('Auto-sync failed: ' + e.message, true); }
      autoBtn.disabled = false; autoBtn.textContent = 'Auto-sync';
    }, 30);
  };
  const autoBtn = h('button', { class: 'btn primary', onclick: autoSync, title: 'Find every bar in the recording automatically. Set bar 1 first (B) for the best result.' }, 'Auto-sync');
  tapBtn.addEventListener('mousedown', e => { e.preventDefault(); tap(); });
  playBtn.onclick = () => { if (audio.paused) { audio.playbackRate = +rate.value; audio.play(); } else audio.pause(); };
  audio.onplay = () => { playBtn.textContent = '❚❚ Pause'; };
  audio.onpause = () => { playBtn.textContent = '▶ Play'; };
  rate.onchange = () => { audio.playbackRate = +rate.value; };
  const shift = ms => { taps = taps.map(t => Math.max(0, t + ms / 1000)); refresh(); };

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
      setTimeout(() => { try { onsets = onsetEnvelope(data, buf.sampleRate); } catch (e) { console.warn(e); } }, 0);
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
  const draw = () => {
    if (!wave || !ovC.isConnected) return;
    const ink = cssVar('--muted'), acc = '#3b82f6', head = '#ef4444', now = audio.currentTime;
    // overview: whole recording, current window shaded
    let [g, w, hh] = fitCanvas(ovC);
    g.fillStyle = ink;
    for (let x = 0; x < w; x++) { const v = wave.peaks[Math.floor(x / w * wave.peaks.length)] / wave.max * (hh / 2 - 2); g.fillRect(x, hh / 2 - v, 1, Math.max(1, 2 * v)); }
    g.fillStyle = 'rgba(59,130,246,.22)'; g.fillRect(view.start / wave.dur * w, 0, Math.max(2, view.len / wave.dur * w), hh);
    g.fillStyle = acc; for (const t of taps) g.fillRect(t / wave.dur * w, 0, 1, hh);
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
    taps.forEach((t, i) => {
      if (t < view.start || t > view.start + view.len) return;
      const x = (t - view.start) / view.len * w;
      g.fillStyle = i === drag ? '#f59e0b' : acc;
      g.fillRect(x - 1, 0, i === 0 ? 3 : 2, hh);
      g.fillText(String(order[i] ? order[i].index + 1 : i + 1), x + 4, 11);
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
    drag = best;
    const move = e2 => {
      const t2 = view.start + (e2.clientX - r.left) / r.width * view.len;
      const lo = best > 0 ? taps[best - 1] + 0.05 : 0, hi = best < taps.length - 1 ? taps[best + 1] - 0.05 : wave.dur;
      taps[best] = clamp(t2, lo, hi); refresh();
    };
    const up = () => { drag = -1; removeEventListener('mousemove', move); removeEventListener('mouseup', up); refresh(); };
    addEventListener('mousemove', move); addEventListener('mouseup', up);
  });
  const zoom = (f, at = 0.5) => {
    if (!wave) return;
    const t = view.start + at * view.len;
    view.len = clamp(view.len * f, 1, 60);
    view.start = clamp(t - at * view.len, 0, Math.max(0, wave.dur - view.len));
  };
  dC.addEventListener('wheel', ev => { ev.preventDefault(); const r = dC.getBoundingClientRect(); zoom(ev.deltaY > 0 ? 1.25 : 0.8, (ev.clientX - r.left) / r.width); }, { passive: false });

  const keyHandler = e => {
    if (e.target.tagName === 'INPUT' && e.target.type === 'text') return;
    if (e.key === 't' || e.key === 'T') { e.preventDefault(); e.stopPropagation(); tap(); }
    else if (e.key === 'b' || e.key === 'B') { e.preventDefault(); e.stopPropagation(); bar1Here(); }
    else if (e.code === 'Space') { e.preventDefault(); e.stopPropagation(); playBtn.click(); }
    else if (e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); taps.pop(); refresh(); }
  };
  document.addEventListener('keydown', keyHandler, true);
  Modal.onClose = () => { cancelAnimationFrame(raf); document.removeEventListener('keydown', keyHandler, true); audio.pause(); URL.revokeObjectURL(url); clicker.ctx?.close(); };

  const save = async () => {
    rec.sync = { fit, points: taps.map((t, k) => ({ barIndex: order[k].index, barOccurence: order[k].occ, barPosition: 0, millisecondOffset: Math.round(t * 1000) })) };
    saveSong();
    Modal.close();
    await setSource('audio');
    toast(taps.length ? `Synced ${taps.length} bar${taps.length === 1 ? '' : 's'} to the recording` : 'Playing the recording from 0:00 at the tab tempo');
  };
  const askRemove = async () => {
    Modal.close();
    if (await confirmBox('Remove recording?', `Remove “${a.name}” from this song? Your notes and any other recordings stay.`, 'Remove')) await removeActiveRecording();
    else openSync();
  };
  const pickFile = replace => { Modal.close(); pickRecording(replace); };

  Modal.open([
    h('h3', {}, 'Line up the recording with the tab'),
    h('p', { class: 'small muted' }, `“${a.name}”`),
    h('p', { class: 'small' }, 'Quickest: click where bar 1 starts on the waveform, press ', h('b', {}, 'Bar 1 starts here'), ' (B), then ', h('b', {}, 'Auto-sync'),
      '. Or press Play and tap ', h('b', {}, 'T'), ' (or the big button) on the ', h('b', {}, 'first beat of every bar'), '. Drag the blue markers to fine-tune. Rewind and tap again to redo from that point.'),
    h('div', { class: 'sync-top' }, playBtn, tlabel, h('span', { class: 'spacer' }), rate),
    h('div', { class: 'wave-wrap' }, ovC, dC, waveMsg,
      h('div', { class: 'wave-tools' },
        h('button', { class: 'btn', onclick: bar1Here, title: 'Put bar 1 at the red playhead (B); other taps move with it' }, 'Bar 1 starts here'),
        autoBtn,
        h('button', { class: 'btn icon', onclick: () => zoom(1.5), title: 'Zoom out' }, '−'),
        h('button', { class: 'btn icon', onclick: () => zoom(1 / 1.5), title: 'Zoom in' }, '+'),
        h('span', { class: 'muted' }, 'Scroll on the waveform to zoom'))),
    tapBtn, status,
    h('div', { class: 'nudge' },
      h('span', { class: 'small muted' }, 'Shift all taps:'),
      ...[[-100, '−100 ms'], [-10, '−10'], [10, '+10'], [100, '+100 ms']].map(([ms, l]) => h('button', { class: 'btn', onclick: () => shift(ms) }, l)),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn', onclick: () => { taps.pop(); refresh(); }, title: 'Backspace' }, 'Undo tap'),
      h('button', { class: 'btn', onclick: () => { taps = []; audio.currentTime = 0; refresh(); } }, 'Start over')),
    list,
    h('div', { class: 'sync-opts' },
      h('label', { class: 'fit-row', title: 'Each tap moves to the nearest note attack within 80 ms' }, snapBox, 'Snap taps to the beat'),
      h('label', { class: 'fit-row', title: 'A short click plays on every bar marker, so you can hear if they line up' }, clickBox, 'Click on bar markers while playing')),
    h('label', { class: 'fit-row' }, fitBox, 'After the last tap, keep the tempo I tapped (recommended)'),
    h('div', { class: 'actions' },
      h('button', { class: 'btn danger left', onclick: askRemove }, 'Remove recording'),
      h('button', { class: 'btn', title: 'Swap this recording’s file; its sync starts over', onclick: () => pickFile(true) }, 'Replace file…'),
      h('button', { class: 'btn', title: 'Keep this one and add another recording of the song (e.g. a backing track without bass)', onclick: () => pickFile(false) }, '+ Another recording…'),
      h('button', { class: 'btn', onclick: () => Modal.close() }, 'Cancel'),
      h('button', { class: 'btn primary', onclick: save }, 'Save & use recording')),
  ], true);
  refresh();
}

/* Open the file picker for a recording: replace = swap the file of the one in use, otherwise add another. */
function pickRecording(replace) { S.audioReplace = replace; $('#audioInput').click(); }
/* Add picked or dropped recordings one after another; the Sync window opens for the last. A tab song takes several,
   a PDF score one. When replacing the recording in use (S.audioReplace), only the first file is used. */
async function addRecordings(files) {
  const list = S.kind === 'tab' && !S.audioReplace ? files : files.slice(0, 1);
  for (let i = 0; i < list.length; i++) await addRecording(list[i], i === list.length - 1);
}
