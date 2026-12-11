/* notes-tab: lining a recording up with the tab by the notes heard (pitch), for auto-sync.
   Plain script (no build step); shares the page's globals with the other files, see core.js.

   How it works: the tab says which notes sound at every moment; the recording is analysed for which of the
   12 pitch classes (C, C#, D ...) are loud at every moment ("chroma"). Dynamic time warping then finds the
   best way to walk through both together, letting the tempo stretch and squeeze as it goes, so it follows
   tempo changes and held notes, works on soft bowed or sung notes, and finds where the song starts after an
   intro. Each bar's start is then sharpened on the note attacks where they are clear (see recordings.js). */
'use strict';

/* In-place radix-2 FFT of re/im (length a power of 2). */
function fftInPlace(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang), half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k, b = a + half;
        const xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}

/* The recording's chroma: 12 values per frame (one frame every hop seconds), each frame scaled to length 1.
   quiet[f] = 1 where the recording is (nearly) silent. */
function recordingChroma(data, sr, hop) {
  const N = 4096, half = N / 2, step = Math.round(hop * sr);
  const n = Math.max(1, Math.floor(data.length / step) + 1);
  const win = new Float32Array(N); for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
  // each FFT bin's semitone (MIDI 33 = 55 Hz up to 96 = 2.1 kHz: bass notes up to the harmonics of a melody)
  const LO = 33, HI = 96, semOf = new Int8Array(half).fill(-1);
  for (let b = 1; b < half; b++) { const m = Math.round(12 * Math.log2(b * sr / N / 440)) + 69; if (m >= LO && m <= HI) semOf[b] = m - LO; }
  const S_ = HI - LO + 1, pow = new Float32Array(S_), lg = new Float32Array(S_);
  const ch = new Float32Array(n * 12), energy = new Float32Array(n), re = new Float32Array(N), im = new Float32Array(N);
  for (let f = 0; f < n; f++) {
    const o = f * step - half; let e = 0; // the window is centred on the frame's time
    for (let i = 0; i < N; i++) { const v = data[o + i] || 0; re[i] = v * win[i]; im[i] = 0; e += v * v; }
    energy[f] = e / N;
    fftInPlace(re, im);
    pow.fill(0);
    for (let b = 1; b < half; b++) { const m = semOf[b]; if (m >= 0) pow[m] += re[b] * re[b] + im[b] * im[b]; }
    for (let m = 0; m < S_; m++) lg[m] = Math.log1p(pow[m]);
    // keep the semitones that stand out from their neighbours (notes), not the broad noise of drums
    const c = ch.subarray(f * 12, f * 12 + 12);
    for (let m = 0; m < S_; m++) {
      let s = 0, k = 0;
      for (let d = -6; d <= 6; d++) { const x = m + d; if (x >= 0 && x < S_ && d) { s += lg[x]; k++; } }
      const v = lg[m] - s / k;
      if (v > 0) c[(m + LO) % 12] += v;
    }
  }
  // quiet: well below the recording's typical loudness
  const sorted = Float32Array.from(energy).sort(), typical = sorted[Math.floor(n * 0.6)] || 0;
  const quiet = new Uint8Array(n);
  for (let f = 0; f < n; f++) {
    const c = ch.subarray(f * 12, f * 12 + 12);
    let s = 0; for (let k = 0; k < 12; k++) s += c[k] * c[k];
    s = Math.sqrt(s);
    if (energy[f] < typical * 0.003 || s < 1e-6) { quiet[f] = 1; c.fill(0); } else for (let k = 0; k < 12; k++) c[k] /= s;
  }
  return { ch, quiet, n, hop };
}

/* The tab's chroma at the tab tempo, from every part with notes (drums don't count; the shown part counts a little
   more). tl: bars in playing order with their times (playbackTimeline). Returns the frames and, for each bar in tl,
   its first frame (fractional). */
function scoreChroma(tl, hop) {
  const total = tl[tl.length - 1].endMs / 1000, n = Math.ceil(total / hop) + 1;
  const ch = new Float32Array(n * 12), barAt = tl.map(b => b.startMs / 1000 / hop);
  let notes = 0;
  for (const b of tl) {
    const mb = S.score.masterBars[b.index], ticks = mb.calculateDuration() || 1, msPerTick = (b.endMs - b.startMs) / ticks;
    for (const tr of S.score.tracks) {
      if (tr.staves.some(st => st.isPercussion)) continue;
      const w = tr.index === S.trackIdx ? 1.5 : 1;
      for (const st of tr.staves) for (const v of st.bars[b.index]?.voices || []) for (const bt of v.beats) {
        if (bt.isRest || !bt.notes.length) continue;
        const t0 = (b.startMs + bt.playbackStart * msPerTick) / 1000, t1 = (b.startMs + (bt.playbackStart + bt.playbackDuration) * msPerTick) / 1000;
        for (const nt of bt.notes) {
          if (nt.isDead || !(nt.realValue >= 0)) continue;
          const pc = nt.realValue % 12; notes++;
          for (let f = Math.max(0, Math.floor(t0 / hop)); f <= Math.min(n - 1, Math.floor(t1 / hop)); f++) {
            // a note is loudest when struck and fades while held
            const age = f * hop - t0;
            ch[f * 12 + pc] += w * (age < 0.25 ? 1 : Math.max(0.35, 1 - (age - 0.25) * 0.3));
          }
        }
      }
    }
  }
  const quiet = new Uint8Array(n);
  for (let f = 0; f < n; f++) {
    const c = ch.subarray(f * 12, f * 12 + 12);
    let s = 0; for (let k = 0; k < 12; k++) s += c[k] * c[k];
    s = Math.sqrt(s);
    if (s < 1e-6) quiet[f] = 1; else for (let k = 0; k < 12; k++) c[k] /= s;
  }
  return { ch, quiet, n, barAt, notes };
}

/* Walk through the tab (rows) and the recording (columns) together, at the least total difference (dynamic time
   warping). The walk may start anywhere in startWin = [first, last] recording frame and end anywhere.
   Returns, for each tab frame, the recording frame it is heard at, and the difference along the way. */
function warpPath(sc, rc, startWin) {
  const N = sc.n, M = rc.n, A = sc.ch, B = rc.ch;
  const cost = (i, j) => {
    if (sc.quiet[i]) return rc.quiet[j] ? 0 : 0.35; // a rest in the tab: something else may be playing
    if (rc.quiet[j]) return 1;
    let d = 0; const a = i * 12, b = j * 12;
    for (let k = 0; k < 12; k++) d += A[a + k] * B[b + k];
    return 1 - d;
  };
  const PEN = 0.08; // waiting on one side (tempo stretching) costs a little more than walking on together
  const dir = new Uint8Array(N * M); // 1 = from the diagonal, 2 = from the row before (tab moves on), 3 = from the left (recording moves on)
  let prev = new Float32Array(M), cur = new Float32Array(M);
  const [s0, s1] = startWin;
  for (let j = 0; j < M; j++) prev[j] = j >= s0 && j <= s1 ? cost(0, j) : Infinity;
  for (let j = 1; j < M; j++) if (prev[j - 1] + cost(0, j) + PEN < prev[j]) { prev[j] = prev[j - 1] + cost(0, j) + PEN; dir[j] = 3; }
  for (let i = 1; i < N; i++) {
    const row = i * M;
    cur[0] = prev[0] + cost(i, 0) + PEN; dir[row] = 2;
    for (let j = 1; j < M; j++) {
      const c = cost(i, j);
      let best = prev[j - 1] + c, d = 1;
      const up = prev[j] + c + PEN; if (up < best) { best = up; d = 2; }
      const left = cur[j - 1] + c + PEN; if (left < best) { best = left; d = 3; }
      cur[j] = best; dir[row + j] = d;
    }
    const t = prev; prev = cur; cur = t;
  }
  let jEnd = 0; for (let j = 1; j < M; j++) if (prev[j] < prev[jEnd]) jEnd = j;
  const total = prev[jEnd];
  if (!isFinite(total)) return null;
  // walk back from the end: the first recording frame each tab frame is heard at, and the difference there
  const at = new Float32Array(N).fill(-1), diff = new Float32Array(N);
  let i = N - 1, j = jEnd, steps = 0;
  while (i >= 0 && j >= 0) {
    at[i] = j; diff[i] = cost(i, j); steps++;
    const d = dir[i * M + j];
    if (i === 0 && d !== 3) break;
    if (d === 1) { i--; j--; } else if (d === 2) i--; else j--;
  }
  return { at, diff, total, mean: total / steps, start: at[0], end: jEnd };
}

/* The tab at one steady tempo against the recording: for each start o (seconds, in the frame window win) and tempo
   ratio k, how well the tab's notes match what is heard, over the tab's first minute. This finds where the song
   starts even when the notes match only loosely (a cover, another mix), as long as the recording keeps about the
   tab's tempo there; the warping walk alone can start a few tenths of a second off, or anywhere when the match is
   loose. Returns { o, k, best, avg, clarity, clear }: clarity is how far the best stands out from the rest; a clear
   start stands out well and matches well (a later repeat of the same part can match a backing track loosely). */
const RIG_CLEAR = 0.75, RIG_BEST = 0.45;
function rigidSearch(sc, rc, win) {
  const hop = rc.hop, lim = Math.min(sc.n, Math.round(60 / hop));
  const score = (o, k, fs) => {
    let s = 0, c = 0; const o0 = o / hop;
    for (let i = 0; i < lim; i += fs) {
      if (sc.quiet[i]) continue;
      const j = Math.round(o0 + k * i); if (j < 0 || j >= rc.n) continue;
      c++; if (rc.quiet[j]) continue;
      let d = 0; const a = i * 12, b = j * 12;
      for (let q = 0; q < 12; q++) d += sc.ch[a + q] * rc.ch[b + q];
      s += d;
    }
    return c > lim / (4 * fs) ? s / c : 0; // most of the tab's first minute must fit in the recording
  };
  const fs = Math.max(1, Math.round(0.2 / hop)), o0 = win[0] * hop, o1 = win[1] * hop;
  let best = { o: o0, k: 1, v: -1 }, sum = 0, cnt = 0;
  for (let k = 0.9; k <= 1.1 + 1e-9; k += 0.01)
    for (let o = o0; o <= o1 + 1e-9; o += 0.2) { const v = score(o, k, fs); sum += v; cnt++; if (v > best.v) best = { o, k, v }; }
  const avg = cnt ? sum / cnt : 0, c = best;
  for (let k = c.k - 0.012; k <= c.k + 0.012 + 1e-9; k += 0.002)
    for (let o = Math.max(o0, c.o - 0.3); o <= Math.min(o1, c.o + 0.3) + 1e-9; o += hop / 2) { const v = score(o, k, 1); if (v > best.v) best = { o, k, v }; }
  const clarity = avg > 0 ? (best.v - avg) / avg : 0;
  return { o: best.o, k: best.k, best: best.v, avg, clarity, clear: clarity >= RIG_CLEAR && best.v >= RIG_BEST };
}

/* Find every bar of tl in the recording by pitch. opts: after (the intro ends here, seconds), anchor (bar 1 is about
   here, seconds), fromBar + fromTime (re-sync: bar fromBar of tl is at fromTime; the bars from there on are found).
   Returns { times (seconds, for tl's bars from fromBar on), doubt (per bar: true = not sure), mean, ratio,
   rig (the steady-tempo search, see rigidSearch) } or null. */
function alignByPitch(data, sr, tl, dur, opts = {}) {
  const from = opts.fromBar || 0;
  const sub = tl.slice(from), base = sub[0].startMs;
  const tl0 = sub.map(b => ({ ...b, startMs: b.startMs - base, endMs: b.endMs - base }));
  const songLen = tl0[tl0.length - 1].endMs / 1000;
  // frame length: 50 ms, longer for long recordings so the work stays about the same
  const hop = Math.max(0.05, Math.sqrt((songLen * dur) / 9e6));
  const rc = opts.rc?.hop === hop ? opts.rc : recordingChroma(data, sr, hop);
  const sc = scoreChroma(tl0, hop);
  if (sc.notes < 8) return null; // drums only, or almost no notes: use the attacks instead
  const fr = t => Math.round(t / hop);
  let win;
  if (opts.fromTime != null) win = [fr(opts.fromTime - 0.15), fr(opts.fromTime + 0.15)];
  else if (opts.anchor != null) win = [fr(opts.anchor - 0.4), fr(opts.anchor + 0.4)];
  else if (opts.after != null) win = [fr(opts.after - 0.5), fr(opts.after + 30)];
  else win = [0, fr(Math.max(1, dur - 0.5 * songLen))];
  const clampWin = w => [Math.max(0, w[0]), Math.min(rc.n - 1, Math.max(0, w[1]))];
  win = clampWin(win);
  // where the song starts at a steady tempo: the walk starts there when it is clear (always looked at, also around
  // a given bar 1 or re-sync point, to tell how clearly the recording's notes match the tab at all)
  const near = opts.fromTime ?? opts.anchor;
  const rig = rigidSearch(sc, rc, near != null ? clampWin([fr(near - 10), fr(near + 10)]) : win);
  if (near == null && rig.clear) win = clampWin([fr(rig.o - 0.4), fr(rig.o + 0.4)]);
  const p = warpPath(sc, rc, win); if (!p) return null;
  // each bar's start: where its first frame is heard (between frames: in proportion)
  const heard = x => { const i = Math.min(sc.n - 1, Math.max(0, Math.floor(x))), k = Math.min(sc.n - 1, i + 1), f = x - i; return (p.at[i] * (1 - f) + p.at[k] * f) * hop; };
  const times = sc.barAt.map(heard);
  // how sure: the average difference over each bar, compared with the song as a whole
  const per = sc.barAt.map((a, k) => {
    const e = k + 1 < sc.barAt.length ? sc.barAt[k + 1] : sc.n; let s = 0, c = 0;
    for (let i = Math.floor(a); i < Math.min(sc.n, Math.ceil(e)); i++) { s += p.diff[i]; c++; }
    return c ? s / c : 1;
  });
  const sorted = [...per].sort((a, b) => a - b), med = sorted[sorted.length >> 1];
  const mad = [...per].map(v => Math.abs(v - med)).sort((a, b) => a - b)[per.length >> 1] || 0.02;
  const doubt = per.map((v, k) => v > Math.max(0.3, med + 3 * mad) || (k > 0 && times[k] - times[k - 1] < 0.12));
  return { times, doubt, mean: p.mean, ratio: (p.end - p.start) * hop / Math.max(0.5, songLen), rc, sc, hop, per, rig };
}
