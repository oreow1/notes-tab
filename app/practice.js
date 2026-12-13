/* notes-tab: count-in and metronome.
   Plain script (no build step); shares the page's globals with the other files, see core.js. */
'use strict';

/* ------------------------------------------------------------------ */
/* Count-in (before playing and before every loop repeat) and the      */
/* metronome over a recording. Web Audio clicks, scheduled ahead.      */
/* ------------------------------------------------------------------ */
/* The metronome's settings, the same for every song (View-independent; set in the metronome menu):
   sound, a louder first beat, clicks between the beats (1: none, 2: eighths, 3: triplets), and the volume of the
   metronome and of the count-in (0 to 1). */
const METRO_SOUNDS = [['beep', 'Beep'], ['wood', 'Woodblock'], ['click', 'Click'], ['cowbell', 'Cowbell'], ['hihat', 'Hi-hat']];
const Metro = {
  defaults: { sound: 'beep', accent: true, sub: 1, vol: 0.8, countVol: 0.8 },
  get() { return { ...this.defaults, ...Prefs.get('metro', {}) }; },
  set(k, v) { Prefs.set('metro', { ...this.get(), [k]: v }); },
};
/* A click sound: short Web Audio sounds scheduled at exact times, which can all be silenced at once.
   Used for the count-in and the metronome (here and in PDF mode, pdf.js) and the Sync window's marker clicks. */
function makeClicker() {
  return {
    ctx: null, nodes: [], noise: null,
    ensure() { this.ctx ??= new AudioContext(); if (this.ctx.state === 'suspended') this.ctx.resume(); return this.ctx; },
    track(n) { this.nodes.push(n); n.onended = () => { const k = this.nodes.indexOf(n); if (k >= 0) this.nodes.splice(k, 1); }; },
    // a plain beep (the Sync window's marker clicks use it as it is)
    blip(t, accent, freq = accent ? 1600 : 1050, peak = accent ? 0.8 : 0.45) {
      const c = this.ctx, o = c.createOscillator(), g = c.createGain();
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + 0.002); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
      o.connect(g).connect(c.destination); o.start(t); o.stop(t + 0.06); this.track(o);
    },
    /* One metronome click at time t in the chosen sound. kind: 'accent' (beat 1), 'beat', or 'sub' (between beats).
       count: a count-in click (its own volume). */
    tick(t, kind, count = false) {
      const m = Metro.get(), vol = count ? m.countVol : m.vol;
      if (!(vol > 0)) return;
      if (kind === 'accent' && !m.accent) kind = 'beat';
      const level = { accent: 1, beat: 0.6, sub: 0.32 }[kind] * vol, hi = kind === 'accent';
      const c = this.ctx, out = c.createGain(); out.connect(c.destination);
      const env = (g, peak, len) => { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + 0.002); g.gain.exponentialRampToValueAtTime(0.0001, t + len); };
      const osc = (type, f, len, peak, f2) => {
        const o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.setValueAtTime(f, t);
        if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + len * 0.6);
        env(g, peak, len); o.connect(g).connect(out); o.start(t); o.stop(t + len + 0.01); this.track(o); return g;
      };
      const noise = (len, peak, filter, f, q = 1) => {
        if (!this.noise || this.noise.sampleRate !== c.sampleRate) {
          const b = c.createBuffer(1, c.sampleRate * 0.3, c.sampleRate), d = b.getChannelData(0);
          for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
          this.noise = b;
        }
        const n = c.createBufferSource(), fl = c.createBiquadFilter(), g = c.createGain();
        n.buffer = this.noise; fl.type = filter; fl.frequency.value = f; fl.Q.value = q; env(g, peak, len);
        n.connect(fl).connect(g).connect(out); n.start(t); n.stop(t + len + 0.01); this.track(n);
      };
      switch (m.sound) {
        case 'wood': osc('sine', hi ? 1900 : 1350, 0.06, level, hi ? 1500 : 1050); noise(0.015, level * 0.35, 'bandpass', hi ? 2600 : 1900, 4); break;
        case 'click': noise(0.012, level * 1.6, 'highpass', hi ? 3500 : 2200); break;
        case 'cowbell': {
          const len = hi ? 0.28 : 0.16, f = hi ? 1 : 0.85;
          const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 900 * f; bp.Q.value = 1.2;
          bp.connect(out);
          for (const hz of [540 * f, 800 * f]) { const o = c.createOscillator(), g = c.createGain(); o.type = 'square'; o.frequency.value = hz; env(g, level * 0.5, len); o.connect(g).connect(bp); o.start(t); o.stop(t + len + 0.01); this.track(o); }
          break;
        }
        case 'hihat': noise(hi ? 0.12 : 0.045, level * 1.2, 'highpass', 7000); break;
        default: osc('sine', hi ? 1600 : 1050, 0.05, level * 0.8);
      }
    },
    stopAll() { for (const o of [...this.nodes]) { try { o.stop(); } catch { } } this.nodes = []; },
  };
}
/* The clicks of one beat that lasts len seconds from t: the beat itself and, with subdivisions on, the clicks
   between it and the next one. */
function beatTicks(t, len, accent) {
  const sub = Metro.get().sub || 1, out = [{ t, kind: accent ? 'accent' : 'beat' }];
  for (let k = 1; k < sub; k++) out.push({ t: t + len * k / sub, kind: 'sub' });
  return out;
}
const Clicks = makeClicker();
/* The recording's own audio element (alphaTab plays the backing track through it). */
const recAudio = () => S.source === 'audio' ? S.api?.player?.output?.audioElement || null : null;
/* Bars in playing order (repeats unrolled) at the tab's tempo; kept until another song is opened. */
function timelineCached() {
  if (S.tlCache?.score !== S.score) S.tlCache = { score: S.score, tl: playbackTimeline() };
  return S.tlCache.tl;
}
/* Every bar and beat in recording time (seconds), from the sync points, mapped the way alphaTab maps them. */
function recordingBeats() {
  const pts = effectiveSyncPoints(), dur = recAudio()?.duration || 0;
  const sig = JSON.stringify(pts) + '|' + dur;
  if (S.beatMap?.sig === sig && S.beatMap.score === S.score) return S.beatMap;
  const tl = timelineCached();
  const synthAt = p => { const b = tl.find(x => x.index === p.barIndex && x.occ === p.barOccurence); return b ? b.startMs + (p.barPosition || 0) * (b.endMs - b.startMs) : null; };
  const segs = pts.map(p => ({ s: synthAt(p), a: p.millisecondOffset })).filter(p => p.s != null).sort((x, y) => x.s - y.s);
  const endS = tl.length ? tl[tl.length - 1].endMs : 0, durMs = isFinite(dur) ? dur * 1000 : 0;
  const ratioOf = (p, q) => q.s > p.s ? (q.a - p.a) / (q.s - p.s) : 1;
  const toRec = s => {
    if (!segs.length) return s;
    let i = 0; while (i + 1 < segs.length && segs[i + 1].s <= s) i++;
    const p = segs[i], q = segs[i + 1];
    const r = q ? ratioOf(p, q) : durMs > p.a && endS > p.s ? (durMs - p.a) / (endS - p.s) : i > 0 ? ratioOf(segs[i - 1], p) : 1;
    return p.a + (s - p.s) * r;
  };
  const bars = tl.map(b => ({ a0: toRec(b.startMs) / 1000, a1: toRec(b.endMs) / 1000, num: S.score.masterBars[b.index]?.timeSignatureNumerator || 4 }));
  return S.beatMap = { sig, score: S.score, bars, beats: barsToTicks(bars) };
}
/* Every click (beats and, with subdivisions on, the clicks between them) of bars given as {a0, a1, num} in
   seconds. Kept for the current subdivision setting. */
function barsToTicks(bars) {
  const out = [];
  for (const b of bars) for (let k = 0; k < b.num; k++) { const len = (b.a1 - b.a0) / b.num; out.push(...beatTicks(b.a0 + len * k, len, k === 0)); }
  return out;
}
/* The metronome while playing a tab: clicks scheduled a little ahead on the Web Audio clock, wherever the music is.
   With a recording it follows the audio element (and the synced beats); with the synth, the tab engine's
   position. The engine reports its position every 50-80 ms and each report arrives a little late, by up to 40 ms
   or so: the clock is taken from the reports that came soonest in the last 2 seconds, so the clicks land on the
   beat rather than late. */
const RecMetro = {
  timer: 0, last: 0, rep: [], sub: 0,
  start() {
    clearInterval(this.timer); // (keeps the position reports: the one Play gave is in them)
    Clicks.ensure(); this.last = null; this.sub = Metro.get().sub;
    this.timer = setInterval(() => this.run(), 25); this.run();
  },
  /* A position report from the tab engine (ms of playing time, the speed included). seed: where playing starts,
     used only until the first real report (the sound starts a little after Play, so it runs early). */
  report(ms, seed = false) {
    if (S.source === 'audio') return;
    const now = performance.now(), off = ms - now;
    if (seed) { this.rep = [{ at: now, off, seed }]; return; }
    let r = this.rep.filter(x => !x.seed);
    const was = this.rep.length ? Math.max(...this.rep.map(x => x.off)) : null;
    if (was != null && Math.abs(off - was) > 150) { r = []; this.last = null; } // jumped (seek, loop, speed change, or Play's start was out of date): count again from here
    r.push({ at: now, off }); while (r.length && r[0].at < now - 2000) r.shift();
    this.rep = r;
  },
  // where the music is now, in seconds of the beat list, and how fast that runs against real time
  clock() {
    const el = recAudio();
    if (S.source === 'audio') return el && !el.paused ? { now: el.currentTime, rate: el.playbackRate || 1 } : null;
    if (!S.playing || !this.rep.length) return null;
    const speed = (S.song?.prefs.speed || 100) / 100;
    return { now: (performance.now() + Math.max(...this.rep.map(x => x.off))) / 1000 * speed, rate: speed };
  },
  ticks() {
    if (S.source === 'audio') return recordingBeats().beats;
    if (S.synthTicks?.score !== S.score || S.synthTicks.sub !== this.sub) {
      const bars = timelineCached().map(b => ({ a0: b.startMs / 1000, a1: b.endMs / 1000, num: S.score.masterBars[b.index]?.timeSignatureNumerator || 4 }));
      S.synthTicks = { score: S.score, sub: this.sub, list: barsToTicks(bars) };
    }
    return S.synthTicks.list;
  },
  run() {
    const ck = this.clock(); if (!ck || !Clicks.ctx) return;
    const sub = Metro.get().sub; if (sub !== this.sub) { this.sub = sub; S.beatMap = null; }
    const { now, rate } = ck, bs = this.ticks();
    if (this.last == null || now < this.last - 0.3 || now > this.last + 1) this.last = now - 0.03; // started or jumped
    const ahead = now + 0.12 * rate;
    let lo = 0, hi = bs.length; while (lo < hi) { const m = (lo + hi) >> 1; if (bs[m].t <= this.last) lo = m + 1; else hi = m; }
    for (let i = lo; i < bs.length && bs[i].t <= ahead; i++) Clicks.tick(Clicks.ctx.currentTime + Math.max(0, bs[i].t - now) / rate, bs[i].kind);
    this.last = Math.max(this.last, ahead);
  },
  stop() { clearInterval(this.timer); this.timer = 0; this.rep.length = 0; },
};
/* One bar at the current position: its length in real seconds (at the current speed) and its beats. */
function currentBarLength() {
  const list = S.api.tickCache?.masterBars || [], tk = S.api.tickPosition;
  let k = list.findIndex(m => tk >= m.start && tk < m.end); if (k < 0) k = 0;
  const num = list[k]?.masterBar.timeSignatureNumerator || 4, speed = (S.song.prefs.speed || 100) / 100;
  let sec;
  if (S.source === 'audio') { const b = recordingBeats().bars[k]; sec = b ? b.a1 - b.a0 : 0; }
  else { const b = timelineCached()[k]; sec = b ? (b.endMs - b.startMs) / 1000 : 0; }
  if (!(sec > 0.2 && sec < 20)) sec = num * 0.5;
  return { sec: sec / speed, num };
}
function countInThenPlay() {
  const c = Clicks.ensure(), { sec, num } = currentBarLength();
  const iv = sec / num, t0 = c.currentTime + 0.08;
  for (let k = 0; k < num; k++) Clicks.tick(t0 + k * iv, k === 0 ? 'accent' : 'beat', true);
  clearTimeout(S.countTimer);
  S.counting = true; updatePlayBtn();
  S.countTimer = setTimeout(() => { S.counting = false; if (S.song && S.kind === 'tab') S.api.play(); updatePlayBtn(); }, (t0 + num * iv - c.currentTime) * 1000);
}
function cancelCountIn() {
  if (!S.counting) return;
  clearTimeout(S.countTimer); S.counting = false; Clicks.stopAll(); updatePlayBtn();
}
function updatePlayBtn() { if (S.kind !== 'pdf') $('#btnPlay').textContent = S.playing || S.counting ? '❚❚' : '▶'; }
function tabPlayPause() {
  if (!S.ready || !S.song) return;
  if (S.counting) { cancelCountIn(); return; }
  if (S.playing) { S.api.pause(); return; }
  const p = S.song.prefs, r = p.loop ? S.api.playbackRange : null;
  if (r && (S.api.tickPosition < r.startTick || S.api.tickPosition >= r.endTick - 10)) S.api.tickPosition = r.startTick;
  if (p.countIn) countInThenPlay(); else S.api.play();
}
function tabStop() { cancelCountIn(); showCursor(); S.api.stop(); }
/* With Count-in on, loops are run here instead of by alphaTab, so every repeat starts with a bar of clicks. */
function loopRepeatWithCountIn() {
  const p = S.song?.prefs;
  if (S.kind !== 'tab' || !p?.loop || !p.countIn) return;
  setTimeout(() => {
    const r = S.api.playbackRange; S.api.tickPosition = r ? r.startTick : 0;
    countInThenPlay();
  }, 0);
}

/* ------------------------------------------------------------------ */
/* The metronome menu                                                  */
/* ------------------------------------------------------------------ */
/* The settings every song shares: sound, louder beat 1, clicks between the beats, and the two volumes. In the
   tab metronome menu and in the PDF ♩ menu. clicker: the one to play a sample with when the sound is changed. */
function metroSettings(clicker = Clicks) {
  const m = Metro.get();
  const sample = () => { const c = clicker.ensure(), t = c.currentTime + 0.03, iv = 0.32; for (let k = 0; k < 2; k++) for (const x of beatTicks(t + k * iv, iv, k === 0)) clicker.tick(x.t, x.kind); };
  const seg = (items, cur, fn) => h('div', { class: 'seg wrap' }, ...items.map(([v, label]) => h('button', { class: v === cur ? 'on' : '', onclick: e => { e.currentTarget.parentNode.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === e.currentTarget)); fn(v); } }, label)));
  const slider = (key, label, title) => {
    const out = h('b', { class: 'tp-pct' }, Math.round(m[key] * 100) + '%');
    const r = h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: m[key], title });
    r.addEventListener('input', () => { Metro.set(key, +r.value); out.textContent = Math.round(r.value * 100) + '%'; });
    if (key === 'vol') r.addEventListener('change', sample);
    return h('div', { class: 'tp-row' }, h('span', {}, label), r, out);
  };
  const acc = h('input', { type: 'checkbox' }); acc.checked = m.accent;
  acc.onchange = () => { Metro.set('accent', acc.checked); sample(); };
  return h('div', { class: 'tp-sec' },
    h('div', { class: 'tp-head' }, 'Click sound ', h('span', { class: 'muted small' }, '(all songs)')),
    seg(METRO_SOUNDS, m.sound, v => { Metro.set('sound', v); sample(); }),
    h('label', { class: 'tp-check' }, acc, 'Louder first beat of each bar'),
    h('div', { class: 'tp-row' }, h('span', {}, 'Between beats'), seg([[1, 'Off'], [2, '8ths'], [3, 'Triplets']], m.sub, v => { Metro.set('sub', v); sample(); })),
    slider('vol', 'Metronome', 'How loud the metronome is while playing'),
    slider('countVol', 'Count-in', 'How loud the bar of clicks before playing is'));
}
/* Tab songs: the metronome menu (the button; M still just turns it on and off). The tempo follows the music: Speed
   changes it. */
function metroPop(e) {
  e?.stopPropagation();
  const pop = $('#tempoPop');
  if (!pop.hidden) { pop.hidden = true; return; }
  renderMetroPop(); pop.hidden = false;
}
function renderMetroPop() {
  const pop = $('#tempoPop'), p = S.song?.prefs; if (!p) return;
  const on = h('button', { class: 'btn toggle' + (p.metronome ? ' on' : ''), title: 'Metronome on or off (M)', onclick: () => togglePref('metronome') }, p.metronome ? 'On' : 'Off');
  const bpm = Math.round(currentBpm());
  pop.innerHTML = '';
  pop.append(
    h('div', { class: 'tp-row' }, h('span', {}, h('b', {}, 'Metronome'), bpm ? h('span', { class: 'muted' }, `  ♩=${bpm}`) : null), on),
    h('p', { class: 'small muted' }, S.source === 'audio' ? 'Clicks on the synced beats of your recording. Its tempo follows the recording; Speed slows both.' : 'Clicks along with the music, at its tempo: Speed changes both.'),
    metroSettings());
}
