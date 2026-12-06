/* notes-tab: count-in and metronome.
   Plain script (no build step); shares the page's globals with the other files, see core.js. */
'use strict';

/* ------------------------------------------------------------------ */
/* Count-in (before playing and before every loop repeat) and the      */
/* metronome over a recording. Web Audio clicks, scheduled ahead.      */
/* ------------------------------------------------------------------ */
/* A click sound: short Web Audio blips scheduled at exact times, which can all be silenced at once.
   Used here, by the Sync window's bar-marker clicks and by PDF mode (pdf.js). */
function makeClicker() {
  return {
    ctx: null, nodes: [],
    ensure() { this.ctx ??= new AudioContext(); if (this.ctx.state === 'suspended') this.ctx.resume(); return this.ctx; },
    blip(t, accent, freq = accent ? 1600 : 1050, peak = accent ? 0.8 : 0.45) {
      const c = this.ctx, o = c.createOscillator(), g = c.createGain();
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + 0.002); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
      o.connect(g).connect(c.destination); o.start(t); o.stop(t + 0.06);
      this.nodes.push(o); o.onended = () => { const k = this.nodes.indexOf(o); if (k >= 0) this.nodes.splice(k, 1); };
    },
    stopAll() { for (const o of [...this.nodes]) { try { o.stop(); } catch { } } this.nodes = []; },
  };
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
  const beats = [];
  for (const b of bars) for (let k = 0; k < b.num; k++) beats.push({ t: b.a0 + (b.a1 - b.a0) * k / b.num, accent: k === 0 });
  return S.beatMap = { sig, score: S.score, bars, beats };
}
/* Metronome over the recording: follows the audio element's clock and clicks on the synced beats. */
const RecMetro = {
  timer: 0, last: 0,
  start() {
    this.stop(); const el = recAudio(); if (!el) return;
    Clicks.ensure(); this.last = el.currentTime - 0.001;
    this.timer = setInterval(() => this.run(), 25); this.run();
  },
  run() {
    const el = recAudio(); if (!el || el.paused || !Clicks.ctx) return;
    const now = el.currentTime, rate = el.playbackRate || 1, bs = recordingBeats().beats;
    if (now < this.last - 0.3 || now > this.last + 1) this.last = now - 0.001; // jumped: seek or loop repeat
    const ahead = now + 0.12 * rate;
    let lo = 0, hi = bs.length; while (lo < hi) { const m = (lo + hi) >> 1; if (bs[m].t <= this.last) lo = m + 1; else hi = m; }
    for (let i = lo; i < bs.length && bs[i].t <= ahead; i++) Clicks.blip(Clicks.ctx.currentTime + Math.max(0, bs[i].t - now) / rate, bs[i].accent);
    this.last = Math.max(this.last, ahead);
  },
  stop() { clearInterval(this.timer); this.timer = 0; },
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
  for (let k = 0; k < num; k++) Clicks.blip(t0 + k * iv, k === 0);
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
function tabStop() { cancelCountIn(); S.api.stop(); }
/* With Count-in on, loops are run here instead of by alphaTab, so every repeat starts with a bar of clicks. */
function loopRepeatWithCountIn() {
  const p = S.song?.prefs;
  if (S.kind !== 'tab' || !p?.loop || !p.countIn) return;
  setTimeout(() => {
    const r = S.api.playbackRange; S.api.tickPosition = r ? r.startTick : 0;
    countInThenPlay();
  }, 0);
}
