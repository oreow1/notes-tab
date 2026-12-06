/* notes-tab: PDF mode. Practise from a PDF score (for example jianpu) with your own recording.
   PDF rendering by pdf.js (Apache 2.0, https://mozilla.github.io/pdf.js/).
   Uses the helpers and state from core.js (S, DB, h, $, toast, Modal ...) and makeClicker from practice.js. */
'use strict';

const Pdf = (() => {
  const P = {
    lib: null, loading: null, doc: null, pages: [], cssW: 0, io: null, ro: null, roT: 0,
    audio: null, url: null, wave: null, playing: false, raf: 0, startTimer: 0,
    clock: null, clockPos: 0,           // click-only practice clock (seconds)
    sel: null,                          // {page,x,y,w,h} (fractions of the page) or {box:id}
    dragging: false, setup: null,
    curLine: null, curPage: -1, band: null, origMetro: '', origHint: '',
  };
  const on = () => S.kind === 'pdf';
  const rec = () => S.song;
  const prefsOf = (p = {}) => Object.assign({ speed: 100, countIn: false, bpm: 72, beats: 4, clickWithRec: false, loop: false, loopRange: null, source: 'click' }, p);

  /* ---------------------------------------------------------------- */
  /* pdf.js: loaded on first use, runs on the page (no worker needed)  */
  /* ---------------------------------------------------------------- */
  const loadScript = src => new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = src;
    s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src)); document.head.append(s);
  });
  async function ensureLib() {
    if (P.lib) return P.lib;
    P.loading ??= (async () => {
      await loadScript('lib/pdf.js'); await loadScript('lib/pdf.worker.js'); await loadScript('lib/pdf-assets.js');
      return window.pdfjsLib;
    })();
    P.lib = await P.loading;
    return P.lib;
  }
  // pdf.js asks for its data files (character maps, fonts, image decoders) through this; they are embedded.
  class AssetFactory {
    async fetch({ kind, filename }) {
      const b = window.TP_PDF_ASSETS?.[kind + '/' + filename];
      if (!b) throw new Error('Missing PDF data file ' + filename);
      return b64ToBytes(b);
    }
  }
  async function loadDoc(bytes) {
    const lib = await ensureLib();
    return lib.getDocument({
      data: bytes.slice(0), isEvalSupported: false, enableXfa: false, useSystemFonts: true, verbosity: 0,
      BinaryDataFactory: AssetFactory, cMapUrl: 'cmaps/', cMapPacked: true, standardFontDataUrl: 'fonts/', wasmUrl: 'wasm/',
    }).promise;
  }

  /* ---------------------------------------------------------------- */
  /* Opening and closing                                               */
  /* ---------------------------------------------------------------- */
  async function importFile(file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let doc;
    try { doc = await loadDoc(bytes); }
    catch (e) { console.error(e); toast(`Couldn't read “${file.name}” as a PDF.`, true); return; }
    const id = await hashBytes(bytes);
    let r = await DB.getSong(id).catch(() => null);
    if (!r) {
      r = {
        id, kind: 'pdf', fileName: file.name, file: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
        title: file.name.replace(/\.pdf$/i, ''), artist: '', pages: doc.numPages,
        added: Date.now(), opened: Date.now(), modified: Date.now(),
        notes: [], boxes: [], sections: [], follow: { mode: 'lines', lines: null, pageT: [] },
        prefs: prefsOf(), audioName: null,
      };
      await DB.putSong(r).catch(e => toast('Could not save to library: ' + e.message, true));
      toast(`Added “${r.title}” to your library`);
    }
    await refreshLibrary();
    open(r, doc);
  }

  async function open(r, doc = null) {
    if (S.kind === 'tab' && S.playing) S.api.stop();
    closeDrawer();
    if (!doc) {
      try { doc = await loadDoc(new Uint8Array(r.file)); }
      catch (e) { console.error(e); toast('This PDF could not be read again: ' + e.message, true); return; }
    }
    teardown();
    r.notes ??= []; r.boxes ??= []; r.sections ??= [];
    r.follow ??= { mode: 'lines', lines: null, pageT: [] }; r.follow.pageT ??= [];
    r.prefs = prefsOf(r.prefs);
    r.opened = Date.now(); r.pages = doc.numPages;
    S.kind = 'pdf'; S.song = r; S.score = null; S.sel = null; S.playing = false;
    P.doc = doc; P.sel = null; P.curLine = null; P.curPage = -1; P.clockPos = 0;
    Prefs.set('lastSong', r.id); saveSong();

    document.body.classList.add('pdf-mode');
    $('#welcome').hidden = true; $('#paper').hidden = true; $('#pdfView').hidden = false;
    $('#songTitle').textContent = r.title; $('#songArtist').textContent = `PDF · ${doc.numPages} page${doc.numPages === 1 ? '' : 's'}`;
    $('#songTitle').title = 'Click to rename';
    document.title = r.title + ' · notes-tab';
    $('#zoomLabel').textContent = Prefs.get('pdfZoom', 100) + '%';
    $('#mixerPop').hidden = true;
    await buildPages();
    $('#sheetScroll').scrollTop = 0;
    if (r.audioName) await loadAudio();
    if (!P.audio) r.prefs.source = 'click';
    setReady(true); $('#seek').disabled = true;
    renderPanel(); renderSelection(); syncUi(); syncViewUi(); refreshLibraryList(); tick();
  }

  /* Leave PDF mode (another song opens, or the song is closed). */
  function leave() {
    if (!on()) return;
    teardown();
    S.kind = 'tab';
    document.body.classList.remove('pdf-mode');
    $('#pdfView').hidden = true; $('#pdfView').innerHTML = '';
    $('#waveBar').hidden = true; $('#seek').hidden = false;
    $('#btnMetro').innerHTML = P.origMetro;
    $('#selHint').textContent = P.origHint;
    $('#songTitle').removeAttribute('title');
    $('#zoomLabel').textContent = Prefs.get('zoom', 115) + '%';
    $('#btnPlay').textContent = '▶';
  }
  function teardown() {
    pause();
    closeSetup(true);
    P.io?.disconnect(); P.ro?.disconnect(); P.io = P.ro = null;
    for (const pg of P.pages) pg.task?.cancel();
    P.pages = [];
    try { P.doc?.destroy(); } catch { }
    P.doc = null;
    releaseAudio();
    $('#tempoPop').hidden = true;
  }

  /* ---------------------------------------------------------------- */
  /* Pages: stacked, fit to width, drawn when near the screen          */
  /* ---------------------------------------------------------------- */
  const pageWidth = () => Math.round(Math.max(240, $('#sheetScroll').clientWidth - 28) * Prefs.get('pdfZoom', 100) / 100);
  async function buildPages() {
    const view = $('#pdfView'); view.innerHTML = '';
    P.pages = [];
    for (let i = 0; i < P.doc.numPages; i++) {
      const page = await P.doc.getPage(i + 1);
      const vp = page.getViewport({ scale: 1 });
      const cv = h('canvas'), ov = h('div', { class: 'ov pov' });
      const el = h('div', { class: 'pdf-page' }, cv, ov);
      view.append(el);
      const pg = { i, page, w: vp.width, h: vp.height, el, cv, ov, rendered: 0, task: null, visible: false };
      ov.addEventListener('pointerdown', e => onDown(pg, e));
      P.pages.push(pg);
    }
    P.cssW = 0; layout();
    P.io = new IntersectionObserver(ents => {
      for (const e of ents) {
        const pg = P.pages.find(p => p.el === e.target); if (!pg) continue;
        pg.visible = e.isIntersecting;
        if (pg.visible) renderPage(pg);
        else if (pg.rendered) { pg.task?.cancel(); pg.cv.width = pg.cv.height = 0; pg.rendered = 0; } // free memory far off screen
      }
    }, { root: $('#sheetScroll'), rootMargin: '1500px 0px' });
    P.pages.forEach(pg => P.io.observe(pg.el));
    let lastW = $('#sheetScroll').clientWidth;
    P.ro = new ResizeObserver(() => {
      const w = $('#sheetScroll').clientWidth;
      if (Math.abs(w - lastW) > 2) { lastW = w; clearTimeout(P.roT); P.roT = setTimeout(layout, 120); }
    });
    P.ro.observe($('#sheetScroll'));
  }
  const pageTop = pg => { const sc = $('#sheetScroll'); return pg.el.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop; };
  function layout() {
    if (!P.pages.length) return;
    const sc = $('#sheetScroll');
    // keep the same spot of the same page at the top while the size changes
    let anchor = null;
    for (const pg of P.pages) { const t = pageTop(pg), hh = pg.el.offsetHeight || 1; if (t + hh > sc.scrollTop) { anchor = { pg, f: (sc.scrollTop - t) / hh }; break; } }
    P.cssW = pageWidth();
    for (const pg of P.pages) {
      pg.el.style.width = P.cssW + 'px';
      pg.el.style.height = Math.round(P.cssW * pg.h / pg.w) + 'px';
      if (pg.visible) renderPage(pg);
    }
    if (anchor && anchor.f > 0) sc.scrollTop = pageTop(anchor.pg) + anchor.f * anchor.pg.el.offsetHeight;
    draw();
  }
  async function renderPage(pg) {
    const dpr = devicePixelRatio || 1, target = Math.round(P.cssW * dpr);
    if (!target || pg.rendered === target) return;
    pg.task?.cancel();
    const vp = pg.page.getViewport({ scale: target / pg.w });
    const cv = document.createElement('canvas'); cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
    pg.rendered = target;
    const task = pg.page.render({ canvas: cv, viewport: vp }); pg.task = task;
    try { await task.promise; }
    catch (e) { if (e?.name !== 'RenderingCancelledException') console.warn(e); if (pg.task === task) { pg.task = null; pg.rendered = 0; } return; }
    if (pg.task !== task) return;
    pg.task = null;
    pg.cv.replaceWith(cv); pg.cv = cv; // swap in the finished drawing, so nothing flashes
  }
  function setZoom(z) {
    z = clamp(Math.round(z / 10) * 10, 50, 200); Prefs.set('pdfZoom', z);
    $('#zoomLabel').textContent = z + '%';
    layout();
  }

  /* ---------------------------------------------------------------- */
  /* Recording                                                        */
  /* ---------------------------------------------------------------- */
  function releaseAudio() {
    if (P.audio) { P.audio.pause(); P.audio.src = ''; }
    if (P.url) URL.revokeObjectURL(P.url);
    P.audio = null; P.url = null; P.wave = null;
  }
  async function loadAudio() {
    const r = rec();
    const a = await DB.getAudio(r.id).catch(() => null);
    releaseAudio();
    if (!a) { r.audioName = null; r.prefs.source = 'click'; saveSong(); return; }
    P.url = URL.createObjectURL(new Blob([a.data], { type: a.type }));
    const el = new Audio(); el.preload = 'auto'; el.preservesPitch = true; el.src = P.url;
    el.onended = () => { if (!P.playing) return; const lr = loopRange(); if (r.prefs.loop && lr) { el.currentTime = lr.start; el.play(); } else pause(); };
    el.onloadedmetadata = () => { syncUi(); tick(); };
    P.audio = el; applySpeed();
    decodeWave(a.data);
  }
  async function decodeWave(buf) {
    try {
      const ctx = new OfflineAudioContext(1, 1, 11025);
      const ab = await ctx.decodeAudioData(buf.slice(0));
      const n = ab.length, ch = ab.numberOfChannels, B = 1600, peaks = new Float32Array(B), per = n / B;
      const chans = []; for (let c = 0; c < ch; c++) chans.push(ab.getChannelData(c));
      let max = 0;
      for (let b = 0; b < B; b++) {
        let m = 0; const s1 = Math.min(n, Math.floor((b + 1) * per));
        for (let i = Math.floor(b * per); i < s1; i += 2) { let v = 0; for (const d of chans) v += d[i]; v = Math.abs(v / ch); if (v > m) m = v; }
        peaks[b] = m; if (m > max) max = m;
      }
      if (rec() && P.audio) { P.wave = { dur: ab.duration, peaks, max: max || 1 }; drawWave(); }
    } catch (e) { console.warn('waveform', e); }
  }
  async function recordingAdded() {
    const r = rec();
    for (const l of r.follow.lines || []) l.t = null;
    r.follow.pageT = []; r.prefs.loopRange = null; r.prefs.loop = false;
    saveSong();
    await loadAudio();
    setSource('audio');
    openSetup();
  }
  async function removeRecording() {
    const r = rec(); if (!r?.audioName) return;
    if (!await confirmBox('Remove recording?', `Remove “${r.audioName}” from this score? Your notes, highlights and sections stay; the line timings are cleared.`, 'Remove')) return;
    closeSetup();
    pause();
    await DB.delAudio(r.id).catch(() => { });
    r.audioName = null; r.prefs.source = 'click'; r.prefs.loop = false; r.prefs.loopRange = null;
    for (const l of r.follow.lines || []) l.t = null;
    r.follow.pageT = [];
    saveSong(); releaseAudio(); setBand(null);
    syncUi(); draw(); renderPanel(); refreshLibraryList(); tick();
  }

  /* ---------------------------------------------------------------- */
  /* Clicks: count-in and metronome (Web Audio, scheduled ahead)       */
  /* ---------------------------------------------------------------- */
  const Click = Object.assign(makeClicker(), { // ensure / blip / stopAll come from practice.js
    timer: 0, next: 0, beat: 0,
    interval() { const p = rec().prefs; return 60 / (p.bpm * p.speed / 100); },
    countIn(t0) { const n = rec().prefs.beats, iv = this.interval(); for (let k = 0; k < n; k++) this.blip(t0 + k * iv, k === 0); return t0 + n * iv; },
    start(t0) {
      clearInterval(this.timer);
      this.next = t0; this.beat = 0;
      const run = () => {
        const c = this.ctx, n = rec()?.prefs.beats || 4;
        while (this.next < c.currentTime + 0.15) { this.blip(this.next, this.beat % n === 0); this.next += this.interval(); this.beat++; }
      };
      run(); this.timer = setInterval(run, 25);
    },
    stop() { clearInterval(this.timer); this.timer = 0; this.stopAll(); },
  });

  /* ---------------------------------------------------------------- */
  /* Transport                                                        */
  /* ---------------------------------------------------------------- */
  const hasAudio = () => !!P.audio;
  const usingAudio = () => hasAudio() && rec()?.prefs.source === 'audio';
  const duration = () => P.audio?.duration || P.wave?.dur || 0;
  function loopRange() {
    const p = rec()?.prefs; if (!p || !usingAudio()) return null;
    const d = duration();
    if (p.loopRange) return { start: p.loopRange.start, end: Math.min(p.loopRange.end, d || p.loopRange.end) };
    return d ? { start: 0, end: d } : null;
  }
  const clockNow = () => P.clock ? P.clock.base + Math.max(0, Click.ctx.currentTime - P.clock.at) : P.clockPos;
  const nowT = () => usingAudio() ? P.audio.currentTime : clockNow();

  function playPause() { P.playing ? pause() : play(); }
  function play() {
    const r = rec(); if (!r) return;
    const p = r.prefs;
    Click.ensure();
    $('#tempoPop').hidden = true;
    P.playing = true; S.playing = true;
    let t0 = Click.ctx.currentTime + 0.06;
    if (p.countIn) t0 = Click.countIn(t0);
    if (usingAudio()) {
      const a = P.audio; applySpeed();
      const lr = p.loop ? loopRange() : null;
      if (lr && (a.currentTime < lr.start - 0.05 || a.currentTime >= lr.end - 0.05)) a.currentTime = lr.start;
      else if (a.ended || (duration() && a.currentTime >= duration() - 0.05)) a.currentTime = 0;
      const startIt = () => { if (!P.playing) return; a.play().catch(e => { toast('The recording could not play: ' + e.message, true); pause(); }); if (p.clickWithRec) Click.start(Click.ctx.currentTime); };
      const wait = (t0 - Click.ctx.currentTime) * 1000;
      if (wait > 15) P.startTimer = setTimeout(startIt, wait); else startIt();
    } else {
      Click.start(t0);
      P.clock = { at: t0, base: P.clockPos };
    }
    updatePlayBtn();
    cancelAnimationFrame(P.raf);
    const frame = () => { tick(); if (P.playing) P.raf = requestAnimationFrame(frame); };
    P.raf = requestAnimationFrame(frame);
  }
  function pause() {
    const was = P.playing;
    P.playing = false; S.playing = false;
    clearTimeout(P.startTimer);
    P.audio?.pause();
    Click.stop();
    if (P.clock) { P.clockPos = clockNow(); P.clock = null; }
    cancelAnimationFrame(P.raf);
    if (was) { updatePlayBtn(); tick(); }
  }
  function stop() {
    pause();
    const lr = rec()?.prefs.loop ? loopRange() : null;
    if (P.audio) P.audio.currentTime = lr ? lr.start : 0;
    P.clockPos = 0;
    setTimeout(tick, 30);
  }
  function seekTo(t) {
    if (!usingAudio()) return;
    P.audio.currentTime = clamp(t, 0, duration() || t);
    tick();
  }
  function applySpeed() {
    const p = rec()?.prefs; if (!p || !P.audio) return;
    P.audio.playbackRate = p.speed / 100; P.audio.preservesPitch = true;
  }
  function setSource(src) {
    const r = rec(); if (!r) return;
    if (src === 'audio' && !hasAudio()) return;
    pause();
    r.prefs.source = src; saveSong();
    syncUi(); tick();
  }
  function updatePlayBtn() {
    $('#btnPlay').textContent = P.playing ? '❚❚' : '▶';
    if (P.setup?.play) P.setup.play.textContent = P.playing ? '❚❚ Pause' : '▶ Play';
  }
  function tick() {
    const r = rec(); if (!r || !on()) return;
    const p = r.prefs;
    let t = nowT();
    if (usingAudio()) {
      if (P.playing && p.loop) { const lr = loopRange(); if (lr && t >= lr.end - 0.03) { P.audio.currentTime = lr.start; t = lr.start; } }
      $('#timeLabel').textContent = `${fmtTime(t * 1000)} / ${fmtTime(duration() * 1000)}`;
      followAt(t);
      drawWave(t);
    } else {
      $('#timeLabel').textContent = `${fmtTime(t * 1000)} · ♩=${p.bpm}`;
    }
    if (P.setup?.time) P.setup.time.textContent = fmtTimeFine(usingAudio() ? t : 0);
  }

  /* ---------------------------------------------------------------- */
  /* Transport bar UI (the shared bottom bar, in PDF mode)              */
  /* ---------------------------------------------------------------- */
  function syncUi() {
    const r = rec(); if (!r || !on()) return;
    const p = r.prefs, a = hasAudio(), useA = usingAudio();
    $('#btnSpeed').innerHTML = `<span class="long">Speed </span>${p.speed}%`;
    $('#speedRange').value = p.speed; $('#speedVal').textContent = p.speed + '%';
    $$('#speedChips button').forEach(b => b.classList.toggle('on', +b.dataset.v === p.speed));
    $('#btnSpeed').disabled = false;
    const lr = p.loopRange;
    $('#btnLoop').classList.toggle('on', !!p.loop && useA);
    $('#loopLabel').textContent = p.loop && useA ? (lr ? `${fmtTime(lr.start * 1000)}–${fmtTime(lr.end * 1000)}` : 'Whole recording') : 'Loop';
    $('#btnLoop').disabled = !useA;
    $('#btnLoop').title = !a ? 'Looping needs a recording: add one with “+ Recording”'
      : !useA ? 'Switch to Recording to loop part of it'
        : p.loop ? 'Looping. Drag on the waveform (or select lines on the page) to loop another part, or press L to stop.'
          : 'Loop the whole recording. Drag on the waveform to loop just part of it (L)';
    $('#btnCountIn').classList.toggle('on', !!p.countIn); $('#btnCountIn').disabled = false;
    $('#btnCountIn').title = `One bar of clicks (${p.beats} beats at ♩=${p.bpm}) before playback starts (C)`;
    $('#btnMetro').innerHTML = `<span class="long">♩=${p.bpm} ▾</span><span class="short">♩</span>`;
    $('#btnMetro').classList.toggle('on', !useA || !!p.clickWithRec); $('#btnMetro').disabled = false;
    $('#btnMetro').title = 'Metronome tempo, beats per bar, and clicking along with the recording (M)';
    $('#srcAudio').disabled = !a;
    $$('#sourceSeg button').forEach(b => b.classList.toggle('on', (b.dataset.src === 'audio') === useA));
    $('#sourceSeg').title = 'Practise with metronome clicks only, or play your recording';
    $('#btnAudio').disabled = false;
    $('#audioLabel').textContent = a ? 'Follow…' : '+ Recording';
    $('#btnAudio').title = a ? `Set up the sheet to follow “${r.audioName}” (tap each line or page turn), or replace the recording` : 'Add an MP3 of the piece to play along with';
    $('#waveBar').hidden = !useA; $('#seek').hidden = useA; $('#seek').disabled = true;
    updatePlayBtn();
    if (!$('#tempoPop').hidden) renderTempoPop();
    drawWave();
  }
  function setSpeed(v) {
    const r = rec(); if (!r) return;
    r.prefs.speed = clamp(Math.round(v / 5) * 5, 25, 150);
    applySpeed(); saveSong(); syncUi(); tick();
  }
  function loopButton() {
    const r = rec(); if (!r) return;
    if (!usingAudio()) { toast(hasAudio() ? 'Switch to Recording (bottom right) to loop part of it.' : 'Looping needs a recording: add one with “+ Recording”.'); return; }
    const p = r.prefs;
    const range = P.sel && !P.sel.box ? selRange(P.sel) : null;
    const same = range && p.loopRange && Math.abs(range.start - p.loopRange.start) < 0.05 && Math.abs(range.end - p.loopRange.end) < 0.05;
    if (range && !same) setLoop(true, range, true);
    else if (!p.loop) setLoop(true);
    else setLoop(false);
  }
  function setLoop(onOff, range, seek = false) {
    const p = rec().prefs;
    p.loop = onOff;
    if (range !== undefined) p.loopRange = range ? { start: range.start, end: range.end } : null;
    saveSong(); syncUi();
    if (onOff && seek && p.loopRange) seekTo(p.loopRange.start);
    renderPanel(); tick();
  }

  /* metronome popover */
  function tempoPop(e) {
    e?.stopPropagation();
    const pop = $('#tempoPop');
    if (!pop.hidden) { pop.hidden = true; return; }
    renderTempoPop(); pop.hidden = false;
  }
  let taps = [];
  function renderTempoPop() {
    const pop = $('#tempoPop'), p = rec().prefs;
    const setBpm = v => { p.bpm = clamp(Math.round(v), 30, 260); saveSong(); syncUi(); tick(); };
    const num = h('input', { type: 'number', min: 30, max: 260, value: p.bpm, class: 'bpm' });
    num.addEventListener('change', () => setBpm(+num.value || p.bpm));
    const rng = h('input', { type: 'range', min: 30, max: 220, value: p.bpm });
    rng.addEventListener('input', () => { p.bpm = +rng.value; num.value = p.bpm; saveSong(); $('#btnMetro .long').textContent = `♩=${p.bpm} ▾`; tick(); });
    rng.addEventListener('change', () => syncUi());
    const tapBtn = h('button', { class: 'btn', title: 'Tap a few times in time with the music' }, 'Tap tempo');
    tapBtn.onclick = () => {
      const t = performance.now(); taps = taps.filter(x => t - x < 2500); taps.push(t);
      if (taps.length >= 3) { const d = (taps[taps.length - 1] - taps[0]) / (taps.length - 1); setBpm(60000 / d); }
    };
    const beats = h('div', { class: 'seg' }, ...[2, 3, 4, 6].map(b => h('button', { class: b === p.beats ? 'on' : '', onclick: () => { p.beats = b; saveSong(); syncUi(); } }, String(b))));
    const cw = h('input', { type: 'checkbox' }); cw.checked = !!p.clickWithRec;
    cw.onchange = () => { p.clickWithRec = cw.checked; saveSong(); syncUi(); if (P.playing && usingAudio()) { if (cw.checked) Click.start(Click.ctx.currentTime); else Click.stop(); } };
    pop.innerHTML = '';
    pop.append(
      h('div', { class: 'tp-row' }, h('b', {}, '♩ ='), h('button', { class: 'btn icon', onclick: () => setBpm(p.bpm - 1) }, '−'), num, h('button', { class: 'btn icon', onclick: () => setBpm(p.bpm + 1) }, '+'), tapBtn),
      rng,
      h('div', { class: 'tp-row' }, h('span', {}, 'Beats per bar'), beats),
      h('label', { class: 'tp-check' }, cw, 'Click along with the recording too'),
      h('p', { class: 'small muted' }, 'With “Click” selected (bottom right) Play gives metronome clicks only. Count-in plays one bar of clicks first. The speed % applies to the clicks too.'));
  }

  /* ---------------------------------------------------------------- */
  /* Waveform strip in the bottom bar: click to jump, drag to loop      */
  /* ---------------------------------------------------------------- */
  function fitCanvas(c) {
    const dpr = devicePixelRatio || 1, w = c.clientWidth, hh = c.clientHeight;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(hh * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(hh * dpr); }
    const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, hh);
    return [g, w, hh];
  }
  let waveDrag = null;
  function drawWave(t = nowT()) {
    const c = $('#waveBar'); if (c.hidden || !rec()) return;
    const [g, w, hh] = fitCanvas(c); if (!w) return;
    const d = duration() || 1, css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
    const p = rec().prefs, lr = waveDrag?.range || p.loopRange;
    if (lr) { g.fillStyle = p.loop || waveDrag ? 'rgba(34,197,94,.28)' : 'rgba(150,150,150,.18)'; g.fillRect(lr.start / d * w, 0, Math.max(2, (lr.end - lr.start) / d * w), hh); }
    if (P.wave) {
      g.fillStyle = css('--muted');
      const pk = P.wave.peaks, k = (hh / 2 - 3) / P.wave.max;
      for (let x = 0; x < w; x++) { const v = pk[Math.floor(x / w * pk.length)] * k; g.fillRect(x, hh / 2 - v, 1, Math.max(1, 2 * v)); }
    } else { g.fillStyle = css('--line'); g.fillRect(0, hh / 2 - 1, w, 2); }
    for (const s of rec().sections) if (s.start != null) { g.fillStyle = s.color; g.fillRect(s.start / d * w, hh - 4, Math.max(2, (s.end - s.start) / d * w), 3); }
    g.fillStyle = 'rgba(59,130,246,.7)';
    for (const l of timedLines()) g.fillRect(l.t / d * w, 0, 1, 5);
    g.fillStyle = '#ef4444'; g.fillRect(t / d * w - 1, 0, 2, hh);
  }
  function wireWave() {
    const c = $('#waveBar');
    c.addEventListener('pointerdown', e => {
      if (!usingAudio() || !duration()) return;
      e.preventDefault(); c.setPointerCapture(e.pointerId);
      const r = c.getBoundingClientRect(), d = duration();
      const tAt = x => clamp((x - r.left) / r.width, 0, 1) * d;
      const t0 = tAt(e.clientX);
      waveDrag = { x: e.clientX, t0, range: null };
      const move = ev => {
        if (Math.abs(ev.clientX - waveDrag.x) < 4 && !waveDrag.range) return;
        const t1 = tAt(ev.clientX); waveDrag.range = { start: Math.min(t0, t1), end: Math.max(t0, t1) }; drawWave();
      };
      const up = () => {
        c.removeEventListener('pointermove', move); c.removeEventListener('pointerup', up);
        const rg = waveDrag.range; waveDrag = null;
        if (rg && rg.end - rg.start >= 0.3) { setLoop(true, rg, true); toast(`Looping ${fmtTime(rg.start * 1000)}–${fmtTime(rg.end * 1000)} · L stops it`); }
        else seekTo(t0);
        drawWave();
      };
      c.addEventListener('pointermove', move); c.addEventListener('pointerup', up);
    });
    c.addEventListener('mousemove', e => {
      if (!duration()) return;
      const r = c.getBoundingClientRect(); Tip.show(fmtTime(clamp((e.clientX - r.left) / r.width, 0, 1) * duration() * 1000) + ' · click to jump, drag to loop', e.clientX, e.clientY - 40);
    });
    c.addEventListener('mouseleave', () => Tip.hide());
  }

  /* ---------------------------------------------------------------- */
  /* Lines on the page and follow-along                                */
  /* ---------------------------------------------------------------- */
  const lines = () => rec()?.follow.lines || [];
  const ordered = () => lines().filter(l => !l.off).sort((a, b) => a.page - b.page || a.y0 - b.y0);
  const timedLines = () => lines().filter(l => !l.off && l.t != null).sort((a, b) => a.t - b.t);
  function lineAtTime(t) { let best = null; for (const l of timedLines()) { if (l.t <= t + 0.05) best = l; else break; } return best; }
  function pageAtTime(t) { const pt = rec().follow.pageT || []; let k = -1; pt.forEach((x, i) => { if (x != null && x <= t + 0.05 && (k < 0 || x >= pt[k])) k = i; }); return k; }
  function lineAt(page, fy) { return lines().find(l => !l.off && l.page === page && fy >= l.y0 - 0.006 && fy <= l.y1 + 0.006) || null; }

  function followAt(t) {
    const f = rec().follow, follow = Prefs.get('follow', true) && P.playing && !P.setup;
    if (f.mode === 'pages') {
      if (P.curLine) { P.curLine = null; setBand(null); }
      const k = pageAtTime(t);
      if (k !== P.curPage) {
        P.curPage = k;
        P.pages.forEach(pg => pg.el.classList.toggle('pcur', pg.i === k));
        if (k >= 0 && follow) scrollToFrac(k, 0, 0);
      }
    } else {
      if (P.curPage >= 0) { P.curPage = -1; P.pages.forEach(pg => pg.el.classList.remove('pcur')); }
      const ln = lineAtTime(t);
      if (ln !== P.curLine) {
        P.curLine = ln; setBand(ln);
        if (ln && follow) {
          const sc = $('#sheetScroll'), pg = P.pages[ln.page];
          const y = pageTop(pg) + ln.y0 * pg.el.offsetHeight - sc.scrollTop;
          if (y < sc.clientHeight * 0.12 || y > sc.clientHeight * 0.5) scrollToFrac(ln.page, ln.y0, 0.28);
        }
      }
    }
  }
  function setBand(ln) {
    P.band ??= h('div', { class: 'pband cur' });
    if (!ln || !P.pages[ln.page]) { P.band.remove(); return; }
    place(P.band, ln.x0, ln.y0, ln.x1 - ln.x0, ln.y1 - ln.y0);
    P.pages[ln.page].ov.prepend(P.band);
  }
  function scrollToFrac(page, y, frac = 0.3) {
    const pg = P.pages[page]; if (!pg) return;
    const sc = $('#sheetScroll');
    sc.scrollTo({ top: Math.max(0, pageTop(pg) + y * pg.el.offsetHeight - sc.clientHeight * frac - (frac === 0 ? 8 : 0)), behavior: 'smooth' });
  }

  /* Find the lines of music on a page from its ink: rows with ink, grouped, small gaps joined. */
  async function detectLines(pg) {
    const W = 700, vp = pg.page.getViewport({ scale: W / pg.w });
    const c = document.createElement('canvas'); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
    await pg.page.render({ canvas: c, viewport: vp, background: '#ffffff' }).promise;
    const { data, width: w, height: hh } = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height);
    const mx0 = Math.floor(w * 0.04), mx1 = Math.ceil(w * 0.96);
    const ink = new Uint16Array(hh), lo = new Int32Array(hh).fill(w), hi = new Int32Array(hh).fill(-1);
    for (let y = 0; y < hh; y++) {
      let n = 0, a = w, b = -1;
      for (let x = mx0; x < mx1; x++) { const k = (y * w + x) * 4; if (data[k] * 0.3 + data[k + 1] * 0.59 + data[k + 2] * 0.11 < 140) { n++; if (x < a) a = x; b = x; } }
      ink[y] = n; lo[y] = a; hi[y] = b;
    }
    const sorted = [...ink].sort((a, b) => a - b), median = sorted[sorted.length >> 1];
    const thr = Math.max(2, (mx1 - mx0) * 0.004, median * 2); // scans with a grey background need a higher bar
    const gapT = Math.max(2, Math.round(hh * 0.011));
    let groups = [], cur = null, last = -1e9;
    for (let y = 0; y < hh; y++) {
      if (ink[y] < thr) continue;
      if (cur && y - last <= gapT) cur.y1 = y; else { cur = { y0: y, y1: y, x0: w, x1: -1 }; groups.push(cur); }
      cur.x0 = Math.min(cur.x0, lo[y]); cur.x1 = Math.max(cur.x1, hi[y]); last = y;
    }
    groups = groups.filter(g => g.y1 - g.y0 >= hh * 0.006);
    // If the gaps come in two clear sizes (e.g. lyrics just under the numbers), join across the small ones.
    const gaps = []; for (let k = 1; k < groups.length; k++) gaps.push(groups[k].y0 - groups[k - 1].y1);
    if (gaps.length >= 3) {
      const s = [...gaps].sort((a, b) => a - b);
      let best = 0, cut = -1, at = 0;
      for (let k = 1; k < s.length; k++) { const q = s[k] / Math.max(1, s[k - 1]); if (q > best) { best = q; cut = s[k - 1]; at = k; } }
      if (best >= 1.8 && cut <= hh * 0.03 && at >= s.length * 0.25 && s.length - at >= s.length * 0.25) {
        const m = [groups[0]];
        for (let k = 1; k < groups.length; k++) {
          const prev = m[m.length - 1], g = groups[k];
          if (g.y0 - prev.y1 <= cut) { prev.y1 = g.y1; prev.x0 = Math.min(prev.x0, g.x0); prev.x1 = Math.max(prev.x1, g.x1); } else m.push(g);
        }
        groups = m;
      }
    }
    const pad = 0.004, wide = g => (g.x1 - g.x0) / (mx1 - mx0) >= 0.45;
    const hs = groups.filter(wide).map(g => g.y1 - g.y0).sort((a, b) => a - b), medH = hs[hs.length >> 1] || 0;
    return groups.map(g => ({
      id: uid(), page: pg.i, t: null,
      y0: Math.max(0, g.y0 / hh - pad), y1: Math.min(1, g.y1 / hh + pad),
      x0: Math.max(0, g.x0 / w - 0.012), x1: Math.min(1, g.x1 / w + 0.012),
      // skipped at first: narrow text (a title, a page number) and thin rows (key and tempo, composer)
      off: !wide(g) || (g.y1 - g.y0) < medH * 0.55,
    }));
  }
  async function detectAll() {
    const out = [];
    for (const pg of P.pages) { try { out.push(...await detectLines(pg)); } catch (e) { console.warn('lines', e); } }
    return out;
  }

  /* ---- follow set-up: tap each line (or page) while the recording plays ---- */
  async function openSetup() {
    const r = rec(); if (!r) return;
    if (!hasAudio()) { pickRecording(false); return; }
    if (P.setup) return;
    if (!r.follow.lines) {
      toast('Finding the lines on each page…');
      r.follow.lines = await detectAll(); saveSong();
    }
    if (!usingAudio()) setSource('audio');
    P.setup = {};
    clearSelection();
    showSetupBar(); draw();
  }
  function closeSetup(silent = false) {
    if (!P.setup) return;
    P.setup = null;
    $('#pdfSetup').hidden = true; $('#pdfSetup').innerHTML = '';
    $('#sheetScroll').style.top = '';
    if (!on()) return;
    draw(); tick(); renderPanel();
    if (!silent) {
      const f = rec().follow, n = f.mode === 'pages' ? (f.pageT || []).filter(x => x != null).length : timedLines().length;
      toast(n ? `The sheet now follows the recording (${n} ${f.mode === 'pages' ? 'page' : 'line'}${n === 1 ? '' : 's'} tapped)` : 'No taps yet: the sheet won’t follow the recording');
    }
  }
  function showSetupBar() {
    const bar = $('#pdfSetup'), st = P.setup, f = rec().follow;
    bar.innerHTML = ''; bar.hidden = false;
    const seg = h('div', { class: 'seg' },
      h('button', { 'data-m': 'lines', title: 'Tap at the start of every line: the current line is highlighted and the page scrolls with it' }, 'Line by line'),
      h('button', { 'data-m': 'pages', title: 'Tap only when each page starts: the page turns by itself' }, 'Page turns'));
    seg.querySelectorAll('button').forEach(b => b.onclick = () => { f.mode = b.dataset.m; saveSong(); P.curLine = null; P.curPage = -1; setBand(null); updateSetupBar(); draw(); tick(); });
    st.seg = seg;
    st.play = h('button', { class: 'btn primary', onclick: playPause, title: 'Space' }, P.playing ? '❚❚ Pause' : '▶ Play');
    st.time = h('span', { class: 'time' }, '0:00.00');
    st.rate = h('select', { class: 'btn', title: 'Slow the recording down while you tap' }, ...[100, 75, 50].map(v => h('option', { value: v }, v + '%')));
    st.rate.value = [100, 75, 50].includes(rec().prefs.speed) ? rec().prefs.speed : 100;
    st.rate.onchange = () => setSpeed(+st.rate.value);
    st.tap = h('button', { class: 'tap-btn small-tap' });
    st.tap.addEventListener('mousedown', e => { e.preventDefault(); tapSetup(); });
    st.info = h('span', { class: 'ps-info' });
    st.hint = h('span');
    bar.append(
      h('div', { class: 'ps-row' }, seg, st.play, st.time, st.rate, st.tap, h('span', { class: 'spacer' }),
        h('button', { class: 'btn', onclick: undoTap, title: 'Backspace' }, 'Undo tap'),
        h('button', { class: 'btn', onclick: startOver }, 'Start over'),
        h('button', { class: 'btn', onclick: () => pickRecording(false), title: 'Use a different recording' }, 'Replace…'),
        h('button', { class: 'btn danger', onclick: removeRecording, title: 'Remove the recording from this score' }, 'Remove'),
        h('button', { class: 'btn primary', onclick: () => closeSetup(), title: 'Esc' }, 'Done')),
      h('div', { class: 'ps-hint' }, h('b', { class: 'ps-title' }, 'Follow along · '), st.info, ' ', st.hint));
    updateSetupBar();
  }
  function setupTargets() {
    const f = rec().follow;
    if (f.mode === 'pages') { f.pageT ??= []; return P.pages.map(pg => ({ page: pg.i, get t() { return f.pageT[pg.i] ?? null; }, set t(v) { f.pageT[pg.i] = v; } })); }
    return ordered();
  }
  function nextTarget() {
    const T = setupTargets();
    let last = -1; T.forEach((x, i) => { if (x.t != null) last = i; });
    return { T, next: T[last + 1] || null, idx: last + 1 };
  }
  function updateSetupBar() {
    const st = P.setup; if (!st) return;
    const f = rec().follow, pages = f.mode === 'pages';
    st.seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.m === f.mode));
    const { T, next, idx } = nextTarget();
    const done = T.filter(x => x.t != null).length;
    st.tap.innerHTML = '';
    st.tap.append('TAP', h('small', {}, 'T key'));
    st.info.textContent = !T.length ? (pages ? '' : 'No lines found: drag across each line on the page to add it')
      : next ? `Next: ${pages ? `page ${next.page + 1}` : `line ${idx + 1} (page ${next.page + 1})`} · ${done} of ${T.length} tapped`
        : `All ${T.length} ${pages ? 'pages' : 'lines'} tapped`;
    st.hint.textContent = pages
      ? 'Press Play, then tap T when each page starts (page 1 too, at its first note). Rewind and tap again to redo from that point.'
      : 'Press Play, then tap T right as each line starts. Dashed boxes are the lines found on the pages: click one to skip it (grey), click again to use it. Missed a line? Drag across it on the page to add it. Rewind and tap again to redo from that point.';
    $('#sheetScroll').style.top = $('#pdfSetup').offsetHeight + 'px';
  }
  function tapSetup() {
    if (!P.setup) return;
    if (!P.playing || !usingAudio()) { toast('Press Play first, then tap along.'); return; }
    const now = P.audio.currentTime;
    const all = setupTargets();
    // rewound? a new tap replaces every tap at or after this point
    let dropped = 0;
    for (const x of all) if (x.t != null && x.t >= now - 0.3) { x.t = null; dropped++; }
    const { next, T } = nextTarget();
    if (!next) { toast(`All ${rec().follow.mode === 'pages' ? 'pages' : 'lines'} are tapped`); return; }
    next.t = now;
    if (dropped) toast(`Re-tapping from here: replaced ${dropped} later tap${dropped === 1 ? '' : 's'}`);
    P.setup.tap.classList.add('flash'); setTimeout(() => P.setup?.tap.classList.remove('flash'), 90);
    saveSong(); updateSetupBar(); draw();
    // keep the next one in view
    const after = T[T.indexOf(next) + 1];
    if (after && rec().follow.mode !== 'pages') scrollToFrac(after.page, after.y0, 0.35);
    else if (rec().follow.mode === 'pages') scrollToFrac(next.page, 0, 0);
  }
  function undoTap() {
    const T = setupTargets().filter(x => x.t != null).sort((a, b) => a.t - b.t);
    if (T.length) { T[T.length - 1].t = null; saveSong(); updateSetupBar(); draw(); }
  }
  function startOver() {
    for (const x of setupTargets()) x.t = null;
    if (P.audio) P.audio.currentTime = 0;
    saveSong(); updateSetupBar(); draw(); tick();
  }

  /* ---------------------------------------------------------------- */
  /* Drawing the overlays on the pages                                 */
  /* ---------------------------------------------------------------- */
  function place(el, x, y, w, hh) {
    el.style.left = x * 100 + '%'; el.style.top = y * 100 + '%';
    if (w != null) el.style.width = w * 100 + '%';
    if (hh != null) el.style.height = hh * 100 + '%';
    return el;
  }
  function sectionAnchor(s) {
    if (s.anchor) return s.anchor;
    if (s.start == null) return null;
    const ln = lineAtTime(s.start + 0.05);
    return ln ? { page: ln.page, x: ln.x0, y: ln.y0 } : null;
  }
  function draw() {
    const r = rec(); if (!on() || !r || !P.pages.length) return;
    for (const pg of P.pages) pg.ov.innerHTML = '';
    for (const b of r.boxes) {
      const pg = P.pages[b.page]; if (!pg) continue;
      pg.ov.append(place(h('div', { class: 'hl pbox' + (P.sel?.box === b.id ? ' picked' : ''), style: `background:color-mix(in srgb,${b.color} var(--hl-pa,33%),transparent);--c:${b.color}` }), b.x, b.y, b.w, b.h));
    }
    if (P.setup) drawSetup();
    for (const s of r.sections) {
      const a = sectionAnchor(s); if (!a || !P.pages[a.page]) continue;
      const tag = place(h('div', { class: 'sec-tag', style: `background:${s.color}`, title: s.start != null ? `${s.name}: click to loop ${fmtTime(s.start * 1000)}–${fmtTime(s.end * 1000)}` : `${s.name}: click to scroll here` }, s.name), a.x, a.y);
      stopAt(tag); tag.addEventListener('click', () => playSection(s));
      P.pages[a.page].ov.append(tag);
    }
    for (const n of r.notes) {
      const pg = P.pages[n.page]; if (!pg) continue;
      const m = place(h('div', { class: 'note-mark pnote' }, '✎'), n.x, n.y);
      stopAt(m);
      m.addEventListener('mouseenter', e => Tip.show(n.text, e.clientX, e.clientY));
      m.addEventListener('mousemove', e => Tip.move(e.clientX, e.clientY));
      m.addEventListener('mouseleave', () => Tip.hide());
      m.addEventListener('click', () => { Tip.hide(); editNote(n); });
      pg.ov.append(m);
    }
    const sel = P.sel;
    if (sel && !sel.box && P.pages[sel.page]) {
      const pg = P.pages[sel.page];
      pg.ov.append(place(h('div', { class: 'sel' }), sel.x, sel.y, sel.w, sel.h));
      if (!P.dragging) pg.ov.append(toolbar(pg, sel, false));
    } else if (sel?.box) {
      const b = r.boxes.find(x => x.id === sel.box);
      if (b && P.pages[b.page]) P.pages[b.page].ov.append(toolbar(P.pages[b.page], b, true)); else P.sel = null;
    }
    if (P.curLine && !P.setup) setBand(P.curLine);
    drawInk();
  }
  function drawSetup() {
    const f = rec().follow;
    if (f.mode === 'pages') {
      const { next } = nextTarget();
      for (const pg of P.pages) {
        const t = f.pageT?.[pg.i];
        pg.ov.append(h('div', { class: 'pgtag' + (t != null ? ' done' : '') + (next && next.page === pg.i ? ' next' : '') },
          `Page ${pg.i + 1}${t != null ? ' · ' + fmtTimeFine(t) : next && next.page === pg.i ? ' · tap when it starts' : ''}`));
      }
      return;
    }
    const ord = ordered(), { next } = nextTarget();
    for (const l of lines()) {
      const pg = P.pages[l.page]; if (!pg) continue;
      const k = ord.indexOf(l);
      const cls = 'pband set' + (l.off ? ' off' : '') + (l.t != null ? ' done' : '') + (l === next ? ' next' : '');
      const label = l.off ? 'skip' : `${k + 1}${l.t != null ? ' · ' + fmtTimeFine(l.t) : ''}`;
      pg.ov.append(place(h('div', { class: cls }, h('span', { class: 'bnum' }, label)), l.x0, l.y0, l.x1 - l.x0, l.y1 - l.y0));
    }
  }
  function toolbar(pg, r, isBox) {
    const W = pg.el.clientWidth, H = pg.el.clientHeight;
    let fb;
    if (isBox) {
      fb = h('div', { class: 'float-bar' },
        h('span', { class: 'fb-label' }, 'Highlight'),
        ...COLORS.map((c, k) => h('button', { class: 'sw', style: `background:${c.c}`, title: `Change to: ${S.colorLabels[k]}`, onclick: () => highlight(c.c) })),
        h('span', { class: 'fb-sep' }),
        h('button', { class: 'btn', title: 'Remove this highlight (Delete)', onclick: () => highlight(null) }, 'Remove'),
        h('button', { class: 'mini', title: 'Close (Esc)', onclick: clearSelection }, '✕'));
    } else {
      const range = selRange(r), canLoop = !!range && usingAudio();
      const looping = range && rec().prefs.loop && rec().prefs.loopRange && Math.abs(rec().prefs.loopRange.start - range.start) < 0.05 && Math.abs(rec().prefs.loopRange.end - range.end) < 0.05;
      fb = h('div', { class: 'float-bar' },
        h('span', { class: 'fb-label' }, `Page ${r.page + 1}`),
        h('button', { class: 'btn', title: 'Pin a note here (N)', onclick: addNote }, '✎ Note'),
        h('button', { class: 'btn', title: range ? 'Name this part (it can be looped from its label)' : 'Name this part of the page', onclick: addSection }, '⧉ Section'),
        h('button', {
          class: 'btn' + (looping ? ' toggle on' : ''), disabled: !canLoop,
          title: canLoop ? (looping ? 'Stop looping (L)' : `Loop these lines: ${fmtTime(range.start * 1000)}–${fmtTime(range.end * 1000)} (L)`)
            : !hasAudio() ? 'Looping needs a recording' : 'Set up “Follow…” first (tap the lines), so the app knows when these lines are played',
          onclick: () => looping ? setLoop(false) : setLoop(true, range, true),
        }, looping ? '⟲ Looping' : '⟲ Loop'),
        h('span', { class: 'fb-sep' }),
        ...COLORS.map((c, k) => h('button', { class: 'sw', style: `background:${c.c}`, title: `Highlight: ${S.colorLabels[k]}`, onclick: () => highlight(c.c) })),
        h('span', { class: 'fb-sep' }),
        h('button', { class: 'mini', title: 'Close (Esc)', onclick: clearSelection }, '✕'));
    }
    stopAt(fb);
    const approxW = isBox ? 290 : 500, x = r.x * W, y = r.y * H;
    fb.style.left = clamp(x, 4, Math.max(4, W - approxW)) + 'px';
    fb.style.top = (y > 56 || pg.i > 0 ? y - 48 : (r.y + r.h) * H + 8) + 'px';
    return fb;
  }

  /* ---------------------------------------------------------------- */
  /* Mouse on the pages                                                */
  /* ---------------------------------------------------------------- */
  function onDown(pg, e) {
    if (e.button !== 0) return;
    const r = pg.ov.getBoundingClientRect();
    const fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height;
    e.preventDefault();
    pg.ov.setPointerCapture(e.pointerId);
    let moved = false, rect = null;
    const move = ev => {
      if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 5) return;
      moved = true;
      const x2 = clamp((ev.clientX - r.left) / r.width, 0, 1), y2 = clamp((ev.clientY - r.top) / r.height, 0, 1);
      rect = { page: pg.i, x: Math.min(fx, x2), y: Math.min(fy, y2), w: Math.abs(x2 - fx), h: Math.abs(y2 - fy) };
      if (P.setup) { P.sel = rect; P.dragging = true; draw(); return; }
      P.sel = rect; P.dragging = true; draw();
    };
    const up = () => {
      pg.ov.removeEventListener('pointermove', move); pg.ov.removeEventListener('pointerup', up); pg.ov.removeEventListener('pointercancel', up);
      P.dragging = false;
      if (P.setup) { P.sel = null; if (moved && rect) setupAddLine(pg, rect, r.height); else setupClick(pg, fx, fy); return; }
      if (moved && rect) {
        if (rect.w * r.width < 8 || rect.h * r.height < 6) P.sel = null;
        draw(); renderSelection(); syncUi();
      } else clickAt(pg, fx, fy);
    };
    pg.ov.addEventListener('pointermove', move); pg.ov.addEventListener('pointerup', up); pg.ov.addEventListener('pointercancel', up);
  }
  function clickAt(pg, fx, fy) {
    const r = rec();
    const box = [...r.boxes].reverse().find(b => b.page === pg.i && fx >= b.x && fx <= b.x + b.w && fy >= b.y && fy <= b.y + b.h);
    if (box) { P.sel = { box: box.id }; draw(); renderSelection(); return; }
    const had = !!P.sel; P.sel = null;
    const ln = lineAt(pg.i, fy);
    if (ln && ln.t != null && usingAudio()) { seekTo(ln.t); P.curLine = null; tick(); }
    else if (r.follow.mode === 'pages' && usingAudio() && r.follow.pageT?.[pg.i] != null && !had) { /* page mode: clicking a page doesn't jump, to keep scrolling free */ }
    draw(); renderSelection(); syncUi();
  }
  function setupClick(pg, fx, fy) {
    if (rec().follow.mode === 'pages') return;
    const l = lines().find(x => x.page === pg.i && fy >= x.y0 && fy <= x.y1 && fx >= x.x0 - 0.06 && fx <= x.x1 + 0.06);
    if (!l) return;
    l.off = !l.off; if (l.off) l.t = null;
    saveSong(); updateSetupBar(); draw();
  }
  function setupAddLine(pg, rect, pxH) {
    if (rec().follow.mode === 'pages' || rect.h * pxH < 8) { draw(); return; }
    const L = rec().follow.lines;
    // drop any lines this new one covers
    for (let k = L.length - 1; k >= 0; k--) { const l = L[k]; if (l.page === pg.i && l.y0 >= rect.y - 0.004 && l.y1 <= rect.y + rect.h + 0.004) L.splice(k, 1); }
    L.push({ id: uid(), page: pg.i, y0: rect.y, y1: rect.y + rect.h, x0: Math.min(rect.x, 0.06), x1: Math.max(rect.x + rect.w, 0.94), off: false, t: null });
    L.sort((a, b) => a.page - b.page || a.y0 - b.y0);
    saveSong(); updateSetupBar(); draw();
  }

  /* ---------------------------------------------------------------- */
  /* Annotations                                                       */
  /* ---------------------------------------------------------------- */
  /* Time range covered by the tapped lines inside a selection box. */
  function selRange(sel) {
    if (!sel || sel.box) return null;
    const inside = timedLines().filter(l => l.page === sel.page && l.y1 > sel.y && l.y0 < sel.y + sel.h);
    if (!inside.length) return null;
    const start = Math.min(...inside.map(l => l.t)), lastT = Math.max(...inside.map(l => l.t));
    const after = timedLines().find(l => l.t > lastT + 0.05);
    return { start, end: after ? after.t : (duration() || lastT + 8) };
  }
  function highlight(color) {
    const r = rec(), sel = P.sel; if (!sel) return;
    if (sel.box) {
      const b = r.boxes.find(x => x.id === sel.box); if (!b) return;
      if (color) b.color = color; else { r.boxes = r.boxes.filter(x => x !== b); P.sel = null; }
    } else if (color) {
      const b = { id: uid(), page: sel.page, x: sel.x, y: sel.y, w: sel.w, h: sel.h, color };
      r.boxes.push(b); P.sel = { box: b.id };
    } else {
      r.boxes = r.boxes.filter(b => !(b.page === sel.page && b.x < sel.x + sel.w && b.x + b.w > sel.x && b.y < sel.y + sel.h && b.y + b.h > sel.y));
      P.sel = null;
    }
    saveSong(); draw(); renderSelection(); refreshLibraryList();
  }
  async function addNote() {
    const sel = P.sel; if (!sel || sel.box) return;
    const v = await askText({ title: `Add a note on page ${sel.page + 1}`, label: 'Ctrl+Enter to save', multiline: true });
    if (!v || v === '\u0000delete') return;
    rec().notes.push({ id: uid(), page: sel.page, x: Math.min(0.97, sel.x + sel.w), y: Math.max(0.01, sel.y), text: v });
    rec().notes.sort((a, b) => a.page - b.page || a.y - b.y);
    P.sel = null;
    saveSong(); draw(); renderPanel(); renderSelection(); refreshLibraryList();
  }
  async function editNote(n) {
    const v = await askText({ title: `Note on page ${n.page + 1}`, label: 'Ctrl+Enter to save', value: n.text, multiline: true, deleteText: 'Delete note' });
    if (v == null) return;
    if (v === '\u0000delete' || v === '') rec().notes = rec().notes.filter(x => x !== n); else n.text = v;
    saveSong(); draw(); renderPanel(); refreshLibraryList();
  }
  async function addSection(fromLoop = false) {
    const r = rec();
    let range = null, anchor = null;
    if (fromLoop === true) {
      if (!r.prefs.loopRange) return;
      range = { ...r.prefs.loopRange };
    } else {
      const sel = P.sel; if (!sel || sel.box) return;
      range = selRange(sel);
      anchor = { page: sel.page, x: sel.x, y: sel.y };
    }
    const name = await askText({ title: 'Name this section', label: range ? `${fmtTime(range.start * 1000)}–${fmtTime(range.end * 1000)} of the recording` : 'No recording time yet: it marks this spot on the page', value: `Section ${r.sections.length + 1}`, okText: 'Add section' });
    if (!name || name === '\u0000delete') return;
    r.sections.push({ id: uid(), name, start: range?.start ?? null, end: range?.end ?? null, anchor, color: SECTION_COLORS[r.sections.length % SECTION_COLORS.length] });
    r.sections.sort((a, b) => (a.start ?? 1e9) - (b.start ?? 1e9) || (a.anchor?.page ?? 0) - (b.anchor?.page ?? 0));
    P.sel = null;
    saveSong(); draw(); renderPanel(); renderSelection(); refreshLibraryList(); drawWave();
  }
  function playSection(s) {
    const a = sectionAnchor(s);
    if (a) scrollToFrac(a.page, a.y, 0.25);
    if (s.start != null && hasAudio()) {
      if (!usingAudio()) setSource('audio');
      setLoop(true, { start: s.start, end: s.end }, true);
    }
  }
  function clearSelection() { P.sel = null; draw(); renderSelection(); syncUi(); }

  /* ---------------------------------------------------------------- */
  /* Right panel                                                       */
  /* ---------------------------------------------------------------- */
  function renderSelection() {
    if (!on()) return;
    const sel = P.sel, isRect = sel && !sel.box;
    $('#selLabel').textContent = isRect ? `Area on page ${sel.page + 1}` : sel?.box ? 'Highlight selected' : 'Drag on the page to mark it';
    $('#selHint').textContent = 'Drag a box over some notes to highlight them, pin a note or name a section. After “Follow…” is set up, click a line to jump there.';
    $('#selHint').hidden = !!sel;
    $('#selActions').hidden = !sel; $('#selClear').hidden = !sel;
    $('#actNote').hidden = !isRect; $('#actSection').hidden = !isRect; $('#actLoop').hidden = !isRect;
    $('#actNote').textContent = '✎ Note';
    if (isRect) $('#actLoop').disabled = !(selRange(sel) && usingAudio());
  }
  function renderPanel() {
    const r = rec(); if (!on() || !r) return;
    const sl = $('#sectionList'), nl = $('#noteList');
    sl.innerHTML = '';
    for (const s of r.sections) {
      const sub = s.start != null ? `${fmtTime(s.start * 1000)} – ${fmtTime(s.end * 1000)}` : s.anchor ? `Page ${s.anchor.page + 1}` : '';
      sl.append(h('div', { class: 'item', onclick: () => playSection(s), title: s.start != null ? 'Click to loop this section' : 'Click to scroll to it' },
        h('span', { class: 'dot', style: `background:${s.color}` }),
        h('div', { class: 'grow' }, h('div', {}, s.name), h('div', { class: 'sub' }, sub)),
        h('div', { class: 'acts' },
          h('button', { class: 'mini', title: 'Rename', onclick: async e => { e.stopPropagation(); const v = await askText({ title: 'Rename section', value: s.name, deleteText: 'Delete section' }); if (v == null) return; if (v === '\u0000delete') r.sections = r.sections.filter(x => x !== s); else if (v) s.name = v; saveSong(); renderPanel(); draw(); drawWave(); } }, '✎'),
          h('button', { class: 'mini', title: 'Delete', onclick: e => { e.stopPropagation(); r.sections = r.sections.filter(x => x !== s); saveSong(); renderPanel(); draw(); drawWave(); } }, '✕'))));
    }
    if (!r.sections.length) sl.append(h('p', { class: 'muted small empty' }, 'Drag a box over a part of the page and press ', h('b', {}, 'Section'), ', or drag on the waveform and save the loop as a section.'));
    const lr = r.prefs.loopRange, dup = lr && r.sections.some(s => s.start != null && Math.abs(s.start - lr.start) < 0.05 && Math.abs(s.end - lr.end) < 0.05);
    if (lr && usingAudio() && !dup) sl.append(h('button', { class: 'btn', style: 'margin-top:4px', onclick: () => addSection(true) }, `+ Save loop ${fmtTime(r.prefs.loopRange.start * 1000)}–${fmtTime(r.prefs.loopRange.end * 1000)} as a section`));

    nl.innerHTML = '';
    for (const n of r.notes) {
      nl.append(h('div', { class: 'item', onclick: () => scrollToFrac(n.page, n.y, 0.3), title: n.text },
        h('span', { class: 'dot', style: 'background:#f59e0b' }),
        h('div', { class: 'grow' }, h('div', {}, n.text.split('\n')[0]), h('div', { class: 'sub' }, `Page ${n.page + 1}`)),
        h('div', { class: 'acts' },
          h('button', { class: 'mini', title: 'Edit', onclick: e => { e.stopPropagation(); editNote(n); } }, '✎'),
          h('button', { class: 'mini', title: 'Delete', onclick: e => { e.stopPropagation(); r.notes = r.notes.filter(x => x !== n); saveSong(); renderPanel(); draw(); } }, '✕'))));
    }
    if (!r.notes.length) nl.append(h('p', { class: 'muted small empty' }, 'Drag a box on the page, then press ', h('b', {}, 'Note'), '.'));
  }

  /* ---------------------------------------------------------------- */
  /* Keyboard and help                                                 */
  /* ---------------------------------------------------------------- */
  function key(e) {
    const k = e.key;
    if (P.setup) {
      if (k === 't' || k === 'T') { e.preventDefault(); tapSetup(); return; }
      if (k === 'Backspace') { e.preventDefault(); undoTap(); return; }
      if (k === 'Escape') { closeSetup(); return; }
      if (k === ' ') { e.preventDefault(); playPause(); return; }
    }
    switch (k) {
      case ' ': e.preventDefault(); playPause(); break;
      case 'Home': e.preventDefault(); stop(); break;
      case 'Escape': clearSelection(); closeDrawer(); $('#tempoPop').hidden = true; break;
      case 'l': case 'L': loopButton(); break;
      case 'c': case 'C': togglePref('countIn'); break;
      case 'm': case 'M': tempoPop(); break;
      case '[': setSpeed(rec().prefs.speed - 5); break;
      case ']': setSpeed(rec().prefs.speed + 5); break;
      case 'n': case 'N': if (P.sel && !P.sel.box) { e.preventDefault(); addNote(); } break;
      case 'f': case 'F': toggleFollow(); break;
      case 'Delete': case 'Backspace': if (P.sel?.box) { e.preventDefault(); highlight(null); } break;
      case 'ArrowLeft': if (usingAudio()) { e.preventDefault(); seekTo(P.audio.currentTime - 5); } break;
      case 'ArrowRight': if (usingAudio()) { e.preventDefault(); seekTo(P.audio.currentTime + 5); } break;
    }
  }
  function showHelp(tab = null) {
    const rows = [
      ['Space', 'Play / pause'], ['Home', 'Back to the start (or loop start)'],
      ['← and →', 'Back / forward 5 seconds'], ['[ and ]', 'Slower / faster by 5%'],
      ['L', 'Loop on/off. With an area selected: loop those lines'], ['C', 'Count-in on/off'],
      ['M', 'Metronome tempo and beats'], ['N', 'Note on the selected area'],
      ['Delete', 'Remove the selected highlight'], ['Esc', 'Clear the selection'],
      ['F', 'Follow the recording on/off'], ['T', 'Tap a line or page (while setting up Follow)'],
      ['D', 'Drawing on/off (Ctrl+Z / Ctrl+Y: undo, redo)'],
      ['Ctrl+O', 'Open a file'], ['?', 'Guide and shortcuts'],
    ];
    openHelp([
      h('h4', { class: 'vhead first' }, 'PDF scores'),
      h('div', { class: 'keys' }, rows.flatMap(([k, d]) => [h('span', {}, h('kbd', {}, k)), h('span', {}, d)])),
      h('p', { class: 'small muted', style: 'margin-top:12px' }, 'Mouse: drag a box on the page to highlight it, pin a note or name a section. Click a highlight to recolour or remove it. On the waveform at the bottom, click to jump and drag to loop. After “Follow…” is set up, click a line on the page to jump there.'),
    ], 'pdf', tab);
  }
  async function rename() {
    const r = rec(); if (!on() || !r) return;
    const v = await askText({ title: 'Rename this score', value: r.title });
    if (!v || v === '\u0000delete') return;
    r.title = v; saveSong();
    $('#songTitle').textContent = v; document.title = v + ' · notes-tab';
    refreshLibraryList();
  }

  function wire() {
    P.origMetro = $('#btnMetro').innerHTML;
    P.origHint = $('#selHint').textContent;
    wireWave();
    $('#songTitle').addEventListener('click', rename);
    addEventListener('resize', () => { if (on()) { drawWave(); if (P.setup) updateSetupBar(); } });
  }

  return {
    importFile, open, leave, wire, key, showHelp, setZoom, playPause, stop, setSpeed, setSource, loopButton,
    highlight, addNote: () => addNote(), addSection: () => addSection(), clearSelection, renderPanel, renderSelection,
    syncUi, openSetup, recordingAdded, tempoPop, draw,
    get selection() { return P.sel; }, get state() { return P; },
  };
})();
