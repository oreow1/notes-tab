/* notes-tab: the standalone metronome: its own tempo and beats per bar, not tied to a song. In the Metronome menu
   (On its own) and in a small floating window with beat lights. The click sound, louder beat 1, clicks between the
   beats and volume are the ones every song shares (Metro, practice.js).
   Only one thing keeps time at once: starting it pauses the song, and playing a song stops it.
   Plain script (no build step); shares the page's globals with the other files, see core.js. */
'use strict';

const SOLO_MIN = 30, SOLO_MAX = 260, SOLO_BEATS = [2, 3, 4, 5, 6, 7];
const Solo = Object.assign(makeClicker(), {
  running: false, timer: 0, raf: 0, next: 0, beat: 0, lit: -1, queue: [], taps: [],
  tab: 'song',   // the Metronome menu's tab: 'song' (with the song) or 'own'
  el: null,      // the floating window, while it is open
  // the tempo starts out as the song's; from the first Start (or once the window is open) it is this metronome's own
  state() { return { bpm: Math.round(currentBpm()) || 80, beats: 4, ...Prefs.get('solo', {}) }; },
  set(k, v) { Prefs.set('solo', { ...Prefs.get('solo', {}), [k]: v }); },
  keepBpm() { this.set('bpm', this.state().bpm); },

  start() {
    if (this.running) return;
    if (S.kind === 'pdf') { if (S.playing) Pdf.playPause(); } else { cancelCountIn(); if (S.playing) S.api.pause(); }
    this.keepBpm();
    const c = this.ensure();
    this.running = true; this.beat = 0; this.next = c.currentTime + 0.08; this.queue = [];
    this.timer = setInterval(() => this.run(), 25); this.run();
    const frame = () => { if (!this.running) return; this.light(); this.raf = requestAnimationFrame(frame); };
    this.raf = requestAnimationFrame(frame);
    this.sync();
  },
  stop() {
    if (!this.running) return;
    this.running = false; clearInterval(this.timer); cancelAnimationFrame(this.raf); this.stopAll();
    this.queue = []; this.lit = -1;
    this.sync();
  },
  toggle() { this.running ? this.stop() : this.start(); },
  // schedule the clicks of the next moment; a change of tempo or beats counts from the next click on
  run() {
    const now = this.ctx.currentTime, p = this.state(), iv = 60 / p.bpm;
    while (this.next < now - 0.05) { this.next += iv; this.beat++; } // the page was asleep: skip what was missed, no burst
    while (this.next < now + 0.15) {
      const k = this.beat % p.beats;
      for (const x of beatTicks(this.next, iv, k === 0)) this.tick(x.t, x.kind);
      this.queue.push({ t: this.next, k });
      this.next += iv; this.beat = k + 1;
    }
  },
  // light the beat that sounds now
  light() {
    const now = this.ctx.currentTime; let k = this.lit;
    while (this.queue.length && this.queue[0].t <= now) k = this.queue.shift().k;
    if (k !== this.lit) { this.lit = k; this.drawLights(); }
  },
  drawLights() { this.el?.querySelectorAll('.mf-lights i').forEach((d, i) => d.classList.toggle('on', i === this.lit)); },

  setBpm(v) { if (!(v > 0)) { this.sync(); return; } this.set('bpm', clamp(Math.round(v), SOLO_MIN, SOLO_MAX)); this.sync(); },
  setBeats(n) { this.set('beats', n); if (this.running) this.beat %= n; this.sync(); },
  tap() {
    const t = performance.now(); this.taps = this.taps.filter(x => t - x < 2500); this.taps.push(t);
    if (this.taps.length >= 3) this.setBpm(60000 * (this.taps.length - 1) / (t - this.taps[0]));
  },

  /* A box to type the tempo in. */
  bpmBox(cls) {
    const box = h('input', { type: 'text', inputmode: 'numeric', maxlength: 3, class: cls, 'data-solo': 'bpm', 'aria-label': 'Tempo in beats per minute', title: 'Click to type a tempo' });
    box.value = this.state().bpm;
    box.addEventListener('focus', () => box.select());
    box.addEventListener('change', () => this.setBpm(+box.value));
    box.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Enter') box.blur();
      if (e.key === 'Escape') { box.value = this.state().bpm; box.blur(); }
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); this.setBpm((+box.value || this.state().bpm) + (e.key === 'ArrowUp' ? 1 : -1)); }
    });
    return box;
  },
  step(d) { return h('button', { class: 'btn icon', title: d < 0 ? 'Slower by 1' : 'Faster by 1', onclick: () => this.setBpm(this.state().bpm + d) }, d < 0 ? '−' : '+'); },
  startBtn() { return h('button', { class: 'btn primary', 'data-solo': 'start', style: 'flex:1', onclick: () => this.toggle() }); },

  /* The "On its own" part of the Metronome menu. */
  menuRows() {
    const p = this.state();
    const rng = h('input', { type: 'range', min: SOLO_MIN, max: SOLO_MAX, value: p.bpm, 'data-solo': 'range', 'aria-label': 'Tempo' });
    rng.addEventListener('input', () => this.setBpm(+rng.value));
    return [
      h('div', { class: 'tp-row' }, h('b', {}, '♩ ='), this.step(-1), this.bpmBox('bpm'), this.step(1),
        h('button', { class: 'btn', style: 'margin-left:auto', title: 'Tap a few times in time with the music', onclick: () => this.tap() }, 'Tap tempo')),
      rng,
      h('div', { class: 'tp-row' }, h('span', {}, 'Beats per bar'),
        h('div', { class: 'seg' }, ...SOLO_BEATS.map(n => h('button', { 'data-beats': n, onclick: () => this.setBeats(n) }, String(n))))),
      h('div', { class: 'tp-row' }, this.startBtn(),
        h('button', { class: 'btn', 'data-solo': 'float', onclick: () => this.el ? this.dock() : this.float() })),
    ];
  },

  /* The floating window: stays over the sheet; drag it by its top edge. */
  float() {
    $('#tempoPop').hidden = true;
    if (this.el) return;
    this.keepBpm();
    const beats = h('select', { class: 'btn', 'data-solo': 'beats', title: 'Beats per bar', 'aria-label': 'Beats per bar' }, ...SOLO_BEATS.map(n => h('option', { value: n }, `${n} / bar`)));
    beats.onchange = () => { this.setBeats(+beats.value); beats.blur(); };
    const head = h('div', { class: 'mf-head', title: 'Drag to move' }, h('span', {}, '⠿ Metronome'),
      h('button', { class: 'btn icon mf-dock', title: 'Back into the Metronome menu', onclick: e => { e.stopPropagation(); this.dock(); } }, '⇲'),
      h('button', { class: 'btn icon', title: 'Stop and close', onclick: () => { this.stop(); this.unfloat(); } }, '✕'));
    const el = this.el = h('div', { class: 'popover metro-float', id: 'metroFloat', role: 'group', 'aria-label': 'Metronome' }, head,
      h('div', { class: 'mf-tempo' }, this.step(-1), h('label', {}, this.bpmBox('mf-bpm'), h('small', { class: 'muted' }, 'BPM')), this.step(1)),
      h('div', { class: 'mf-lights' }),
      h('div', { class: 'mf-foot' }, this.startBtn(), h('button', { class: 'btn', title: 'Tap tempo: tap a few times in time with the music', onclick: () => this.tap() }, 'Tap'), beats));
    // the mouse leaves the keyboard with the song (Space plays it, or stops these clicks); reached with Tab, the buttons work as usual
    el.addEventListener('mousedown', e => { if (e.target.closest('button')) e.preventDefault(); });
    el.addEventListener('keydown', e => { if (e.target.matches('button,select')) e.stopPropagation(); });
    head.addEventListener('pointerdown', e => {
      if (e.target.closest('button')) return;
      const r = el.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
      head.setPointerCapture(e.pointerId);
      const move = m => this.place(m.clientX - dx, m.clientY - dy);
      const up = () => { head.removeEventListener('pointermove', move); const q = el.getBoundingClientRect(); this.set('pos', { x: q.left, y: q.top }); };
      head.addEventListener('pointermove', move);
      head.addEventListener('pointerup', up, { once: true }); head.addEventListener('pointercancel', up, { once: true });
    });
    document.body.append(el);
    const pos = this.state().pos, r = el.getBoundingClientRect();
    this.sync();
    this.place(pos?.x ?? innerWidth - r.width - 24, pos?.y ?? innerHeight - r.height - 130);
  },
  // put the window at x, y (screen pixels), always fully on screen
  place(x, y) {
    if (!this.el) return;
    const z = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ui-zoom')) || 1, r = this.el.getBoundingClientRect();
    this.el.style.left = clamp(x, 4, Math.max(4, innerWidth - r.width - 4)) / z + 'px';
    this.el.style.top = clamp(y, 4, Math.max(4, innerHeight - r.height - 4)) / z + 'px';
  },
  unfloat() { this.el?.remove(); this.el = null; this.sync(); },
  dock() { this.unfloat(); this.tab = 'own'; renderMetroPop(); $('#tempoPop').hidden = false; },

  /* Show the current tempo, beats and state in the menu, the floating window and the bottom bar. */
  sync() {
    const p = this.state();
    for (const root of [$('#tempoPop'), this.el]) {
      if (!root) continue;
      root.querySelectorAll('[data-solo=bpm]').forEach(b => { b.value = p.bpm; });
      root.querySelectorAll('[data-solo=range]').forEach(b => { b.value = p.bpm; });
      root.querySelectorAll('[data-solo=start]').forEach(b => { b.textContent = this.running ? '■ Stop' : '▶ Start'; });
      root.querySelectorAll('[data-solo=float]').forEach(b => { b.textContent = this.el ? '⇲ Close window' : '⇱ Float'; b.title = this.el ? 'Close the floating window (the clicks carry on)' : 'Open it in a small window that stays over the sheet'; });
      root.querySelectorAll('[data-beats]').forEach(b => b.classList.toggle('on', +b.dataset.beats === p.beats));
      root.querySelectorAll('[data-solo=beats]').forEach(b => { b.value = p.beats; });
    }
    const lights = this.el?.querySelector('.mf-lights');
    if (lights && lights.children.length !== p.beats) lights.replaceChildren(...Array.from({ length: p.beats }, () => h('i')));
    this.drawLights();
    if (S.kind === 'tab') { syncTransportUi(); updateBpm(); }
  },
});
addEventListener('resize', () => { if (Solo.el) { const r = Solo.el.getBoundingClientRect(); Solo.place(r.left, r.top); } });
