/* notes-tab: main. Start-up, opening songs, view options, sound source, transport, selection,
   the overlay on the sheet, right panel, mixer and the UI wiring.
   Plain script (no build step); shares the page's globals with the other files, see core.js. */
'use strict';

async function init() {
  S.sfBuiltIn = b64ToBytes(window.TP_SOUNDFONT_B64); delete window.TP_SOUNDFONT_B64;
  S.sf = S.sfBuiltIn; S.sfName = null;
  try { await DB.open(); } catch (e) { toast('Library storage is unavailable in this browser: ' + e.message, true); }
  const custom = DB.db ? await DB.getKv('soundfont').catch(() => null) : null;
  if (custom?.data) { S.sf = new Uint8Array(custom.data); S.sfName = custom.name; }

  const at = alphaTab;
  const zoom = Prefs.get('zoom', 115);
  // Handwriting (Petaluma Script) for labels, bar notes and bar numbers: loaded before the first song is drawn.
  let handFont = Promise.resolve();
  if (window.TP_PETALUMA_URL) {
    const f = new FontFace('Petaluma Script', `url(${window.TP_PETALUMA_URL})`);
    handFont = f.load().then(() => { document.fonts.add(f); }).catch(e => console.warn('label font', e));
    delete window.TP_PETALUMA_URL;
  }
  // Notation in Petaluma (handwritten, easier to read); Bravura only if Petaluma is missing.
  const petaluma = S.petaluma = look().music !== 'bravura' && !!(window.TP_PETALUMA_MUSIC_URL && window.TP_PETALUMA_META);
  S.api = new at.AlphaTabApi($('#at'), {
    core: {
      useWorkers: false, fontDirectory: '', includeNoteBounds: true,
      smuflFontSources: new Map([[at.FontFileFormat.Woff2, petaluma ? window.TP_PETALUMA_MUSIC_URL : window.TP_BRAVURA_URL]]),
    },
    display: { layoutMode: at.LayoutMode.Page, scale: zoom / 100, staveProfile: staveProfileFor(staffMode()) },
    player: {
      playerMode: at.PlayerMode.EnabledSynthesizer,
      outputMode: at.PlayerOutputMode.WebAudioScriptProcessor,
      enableCursor: true, enableAnimatedBeatCursor: true, enableUserInteraction: true,
      scrollMode: at.ScrollMode.Off, // on only while playing, see applyFollow()
      scrollElement: $('#sheetScroll'), scrollOffsetY: -60, scrollSpeed: 250,
    },
  });
  $('#zoomLabel').textContent = zoom + '%';
  const res = S.api.settings.display.resources;
  if (petaluma) {
    const es = new at.EngravingSettings(); es.fillFromSmufl(window.TP_PETALUMA_META); res.engravingSettings = es;
  }
  delete window.TP_PETALUMA_MUSIC_URL; delete window.TP_PETALUMA_META;
  // colours, fonts, sizes and spacing from the theme and Settings (font files the user added load first);
  // bar numbers come out handwritten in the labels' ink, not alphaTab's small red ones
  await loadUserFonts();
  applyLook(false);
  S.api.loadSoundFont(S.sf);
  wireApi();
  wireUi();
  syncViewUi();
  await refreshLibrary();
  await handFont;
  const last = Prefs.get('lastSong', null);
  if (last && S.songs.find(s => s.id === last)) openSongById(last);
}

/* ------------------------------------------------------------------ */
/* alphaTab events                                                     */
/* ------------------------------------------------------------------ */
function wireApi() {
  const api = S.api;
  api.scoreLoaded.on(score => { S.score = score; });
  api.renderStarted.on(() => { $('#loading').hidden = false; });
  api.postRenderFinished.on(() => { $('#loading').hidden = true; shrinkTimeSigs(); raiseGraceNumbers(); linkifyScore(); applyLoop(); drawOverlay(); drawInk(); S.renderSeq++; });
  // alphaTab adds lines to the page lazily as you scroll: shrink their time signatures, put their grace notes small at
  // the top left of their note (jianpu.js), and link web addresses, too
  let tsTimer = 0;
  new MutationObserver(muts => {
    if (!muts.some(m => m.target.closest?.('.at-surface'))) return; // ignore the overlay redrawing
    clearTimeout(tsTimer); tsTimer = setTimeout(() => { shrinkTimeSigs(); raiseGraceNumbers(); linkifyScore(); }, 30);
  }).observe($('#at'), { childList: true, subtree: true });
  // a web address in the score (e.g. a YouTube link as the subtitle) opens in a new tab
  $('#at').addEventListener('click', e => {
    const a = e.target.closest?.('text.score-link'); if (!a) return;
    e.preventDefault(); e.stopPropagation();
    window.open(a.dataset.href, '_blank', 'noopener');
  }, true);
  $('#at').addEventListener('mousedown', barStartsNow, true);
  api.playerReady.on(() => setReady(true));
  api.soundFontLoadFailed?.on?.(e => {
    console.error(e);
    if (S.sf !== S.sfBuiltIn) { toast('That soundfont could not be loaded. Going back to the built-in sounds.', true); useBuiltInSounds(); }
  });
  api.midiLoaded.on(e => {
    S.endTime = e.endTime;
    applyPlayerPrefs();
    updateTime(0, e.endTime);
  });
  api.playerStateChanged.on(e => {
    S.playing = e.state === 1;
    if (S.playing) Solo.stop(); // one beat at a time
    applyFollow();
    if (!S.playing) S.barPlay = null; // paused by hand: ▶ Bar is over
    updatePlayBtn();
    if (S.playing && metroOn()) { RecMetro.report(S.api.timePosition, true); RecMetro.start(); } else if (!S.playing) RecMetro.stop();
  });
  api.playerFinished.on(loopRepeatWithCountIn);
  api.playerPositionChanged.on(e => { if (S.playing) RecMetro.report(e.currentTime); S.endTime = e.endTime; S.curTick = e.currentTick; if (!S.seeking) updateTime(e.currentTime, e.endTime); updateBpm(); if (S.barPlay) barPlayCheck(e.currentTick); });
  api.beatMouseDown.on(beat => { S.selDown = beat.voice.bar.index; });
  api.beatMouseUp.on(beat => {
    if (S.selDown == null) return;
    const end = beat ? beat.voice.bar.index : S.selDown;
    const a = Math.min(S.selDown, end), b = Math.max(S.selDown, end);
    S.selDown = null;
    S.sel = { start: a, end: b };
    // alphaTab finishes its own click/drag handling after this event, so settle the loop range afterwards:
    // a drag while looping becomes the new loop; a plain click keeps the existing loop.
    setTimeout(() => {
      const p = S.song?.prefs;
      if (p?.loop && b > a) setLoop(true, { start: a, end: b });
      else applyLoop();
      renderSelection(); drawOverlay();
    }, 0);
  });
  api.error.on(e => { console.error(e); toast('Tab engine error: ' + (e?.message || e), true); });
  wireSteady(api); // redraws keep the old drawing up until the new one is ready, and keep your place (steady.js)
}
function setReady(v) {
  S.ready = v;
  for (const id of ['#btnPlay', '#btnStop', '#seek']) $(id).disabled = !v;
}
function applyPlayerPrefs() {
  const api = S.api, p = S.song?.prefs; if (!p || !S.score) return;
  api.playbackSpeed = p.speed / 100;
  api.countInVolume = 0; // the app plays its own count-in (also before loop repeats and with a recording)
  api.metronomeVolume = 0; // the app plays its own metronome (RecMetro), in the sound picked in its menu
  applyLoop();
  if (S.source === 'synth') {
    S.score.tracks.forEach((t, i) => {
      const m = p.mixer[i] || {};
      api.changeTrackMute([t], !!m.m);
      api.changeTrackSolo([t], !!m.s);
      api.changeTrackVolume([t], m.v ?? 1);
    });
    api.masterVolume = clickOnly() ? 0 : p.masterVol ?? 1;
  } else {
    api.masterVolume = p.recVol ?? 1;
  }
  syncTransportUi();
}

/* ------------------------------------------------------------------ */
/* Opening songs                                                       */
/* ------------------------------------------------------------------ */
const AUDIO_EXT = /\.(mp3|m4a|wav|ogg|oga|flac|aac|opus|webm)$/i;

async function importTabFile(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let score;
  try { score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, S.api.settings); }
  catch (e) { console.error(e); toast(`Couldn't read “${file.name}”. Is it a Guitar Pro or MusicXML file?`, true); return; }
  const id = await hashBytes(bytes);
  let rec = await DB.getSong(id).catch(() => null);
  if (!rec) {
    rec = newSongRecord(id, file.name, bytes, score);
    await DB.putSong(rec).catch(e => toast('Could not save to library: ' + e.message, true));
    toast(`Added “${rec.title}” to your library`);
  }
  await refreshLibrary();
  openSong(rec, score);
}
async function openSongById(id) {
  const rec = await DB.getSong(id); if (rec) openSong(rec);
}
function openSong(rec, parsedScore = null) {
  if (S.emode) setEditMode(false);
  S.notePx = 0;
  cancelCountIn(); // also when a PDF is opened in the middle of a tab's count-in
  if (rec.kind === 'pdf') { Pdf.open(rec); return; }
  if (S.kind === 'pdf') Pdf.leave();
  const api = S.api;
  if (S.playing) api.stop();
  closeDrawer();
  let score = parsedScore;
  if (!score) {
    try { score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(new Uint8Array(rec.file), api.settings); }
    catch (e) { toast('This song file could not be read again: ' + e.message, true); return; }
    if (rec.fileOrig) { unstringTracks(score, rec.pitched); applyFileLook(score, rec.look); applyKeptMarks(score, rec.keep); } // an edited song: parts without strings stay that way
  }
  // fill in anything older versions of the app did not store
  rec.notes ??= []; rec.highlights ??= {}; rec.sections ??= []; rec.fingers ??= [];
  rec.sync ??= emptySync(); rec.sync.fit ??= true;
  ensureRecordings(rec);
  rec.prefs = Object.assign(defaultPrefs(), rec.prefs || {});
  if (rec.prefs.loopRange && rec.prefs.loopRange.end >= score.masterBars.length) rec.prefs.loopRange = null;
  rec.opened = Date.now();
  S.song = rec; S.score = score; S.sel = null;
  Prefs.set('lastSong', rec.id);
  saveSong();

  let t = rec.prefs.track;
  if (t == null || t >= score.tracks.length) t = defaultTrack(score);
  S.trackIdx = t;
  applyStaveProfile(false);
  ensureLabelSpace(false);

  $('#welcome').hidden = true; $('#paper').hidden = false;
  $('#songTitle').textContent = rec.title; $('#songArtist').textContent = rec.artist;
  document.title = rec.title + ' · notes-tab';
  fillTrackSelect();
  $('#sheetScroll').scrollTop = 0;

  setReady(false);
  const wantAudio = rec.prefs.source === 'audio' && rec.audioName;
  if (wantAudio) {
    setSource('audio', true);
  } else {
    if (S.source !== 'synth') switchPlayerMode('synth');
    api.renderScore(score, [t]);
  }
  renderPanel(); syncTransportUi(); refreshLibraryList();
}
function defaultTrack(score) {
  const tracks = score.tracks;
  const notDrums = t => !t.staves[0]?.isPercussion;
  let i = tracks.findIndex(t => notDrums(t) && /bass/i.test(t.name));
  if (i < 0) i = tracks.findIndex(t => notDrums(t) && t.playbackInfo.program >= 32 && t.playbackInfo.program <= 39);
  if (i < 0) i = tracks.findIndex(t => { const tu = t.staves[0]?.tuning || []; return notDrums(t) && tu.length && tu.length <= 6 && Math.min(...tu) < 36; });
  return i < 0 ? 0 : i;
}
function trackLabel(t, i) {
  const st = t.staves[0];
  let kind = st?.isPercussion ? 'Drums' : '';
  if (!kind && st?.tuning?.length) kind = `${st.tuning.length}-string`;
  const name = (t.name || 'Track').trim();
  return `${i + 1}. ${name}${kind && kind.toLowerCase() !== name.toLowerCase() ? ' · ' + kind : ''}`;
}
/* The part button in the top bar shows the part on screen; it opens the parts list with the mixer. */
function fillTrackSelect() {
  const t = S.score.tracks[S.trackIdx];
  $('#partName').textContent = t ? trackLabel(t, S.trackIdx).replace(/^\d+\. /, '') : 'Part';
  $('#btnPart').disabled = false; $('#btnSound').disabled = false; $('#btnEdit').disabled = false;
}
/* Show another part (instrument) of the song. */
function pickTrack(i) {
  if (!S.score?.tracks[i] || i === S.trackIdx) return;
  S.trackIdx = i;
  if (S.song) { S.song.prefs.track = S.trackIdx; saveSong(); }
  applyStaveProfile(false);
  if (S.emode) { S.nsel = null; S.nselTo = null; }
  ensureLabelSpace(false);
  S.api.renderTracks([S.score.tracks[S.trackIdx]]);
  fillTrackSelect();
  if (!$('#mixerPop').hidden) renderMixer();
}
/* The start screen (no song open): your most recent songs, to open with one click. */
function renderWelcome() {
  const box = $('#recentSongs'); if (!box) return;
  const songs = (S.songs || []).slice(0, 5);
  box.hidden = !songs.length;
  box.replaceChildren(h('h4', {}, 'Recent songs'), ...songs.map(s => h('button', { class: 'recent-item', onclick: () => openSongById(s.id), title: s.fileName || '' },
    h('span', { class: 't' }, s.title), h('span', { class: 'a' }, s.kind === 'pdf' ? 'PDF' : s.artist || ''))));
}
/* The sample song that comes with the app (samples folder). A page opened from disk can't read it itself,
   so then the file picker opens for you to pick it. */
const SAMPLE_FILE = 'Test Groove (sample).gp';
async function openSample() {
  try {
    const r = await fetch('samples/' + encodeURIComponent(SAMPLE_FILE));
    if (!r.ok) throw new Error(r.status);
    await importTabFile(new File([await r.blob()], SAMPLE_FILE));
  } catch {
    toast(`Pick “${SAMPLE_FILE}” in the app's samples folder.`);
    $('#fileInput').click();
  }
}
function closeSong() {
  if (S.emode) setEditMode(false);
  setDrawMode(false);
  if (S.kind === 'pdf') Pdf.leave();
  else { cancelCountIn(); if (S.playing) S.api.stop(); }
  S.song = null; S.sel = null;
  Prefs.set('lastSong', null);
  $('#paper').hidden = true; $('#welcome').hidden = false;
  $('#songTitle').textContent = 'No song open'; $('#songArtist').textContent = '';
  document.title = 'notes-tab';
  $('#partName').textContent = 'Part';
  $('#btnPart').disabled = true; $('#btnSound').disabled = true; $('#btnEdit').disabled = true; $('#mixerPop').hidden = true;
  $('#btnDraw').disabled = true; if (isFull()) setFullscreen(false);
  setReady(false); updateTime(0, 0);
  renderPanel(); renderSelection(); syncTransportUi(); renderWelcome();
}

/* ------------------------------------------------------------------ */
/* View options: tab only, follow cursor, zoom, theme, sounds          */
/* ------------------------------------------------------------------ */
/* Staff mode: 'tab' (tab only), 'both' (notation + tab) or 'score' (notation only).
   Each song keeps its own choice in prefs.staff; songs without one use the default for new songs (Prefs 'staff').
   Older versions stored a global tabOnly flag. */
const STAFF_MODES = ['tab', 'both', 'score'];
const STAFF_NAMES = { tab: 'Tab only', both: 'Notation and tab', score: 'Notation only' };
function defaultStaffMode() { const m = Prefs.get('staff', null); return STAFF_MODES.includes(m) ? m : (Prefs.get('tabOnly', true) ? 'tab' : 'both'); }
/* A part with no tab (e.g. an erhu or violin MusicXML) can only be shown as notation; drum parts have their own staff. */
function trackHasTab() {
  const st = S.score?.tracks[S.trackIdx]?.staves[0];
  return !st || st.isPercussion || (st.tpOrig ? st.tpOrig.tab : st.showTablature) !== false || !!st.tuning?.length;
}
function songStaffMode() { const m = S.kind === 'tab' ? S.song?.prefs?.staff : null; return STAFF_MODES.includes(m) ? m : defaultStaffMode(); }
function staffMode() { return trackHasTab() ? songStaffMode() : 'score'; }
function staveProfileFor(m) { const P = alphaTab.StaveProfile; return m === 'tab' ? P.Tab : m === 'score' ? P.Score : P.Default; }
/* Jianpu (numbered notation, alphaTab's own): 'off', 'add' (a jianpu line under what the staff mode shows)
   or 'only' (just jianpu). Kept per song in prefs.jianpu; a labels file can switch it on ("jianpu": "add"). */
const JIANPU_MODES = ['off', 'add', 'only'];
const JIANPU_NAMES = { off: 'Jianpu off', add: 'Jianpu line added', only: 'Jianpu only' };
function jianpuMode() { const m = S.kind === 'tab' ? S.song?.prefs?.jianpu : null; return JIANPU_MODES.includes(m) ? m : 'off'; }
/* Which lines each staff of the shown part draws. alphaTab reads these flags from the score itself, so the
   file's own flags are remembered (st.tpOrig) and put back when jianpu is off. Returns true if anything changed. */
function applyStaffFlags() {
  const tr = S.score?.tracks[S.trackIdx]; if (!tr) return false;
  const jp = jianpuMode(), mode = staffMode();
  let changed = false;
  for (const st of tr.staves) {
    if (st.isPercussion) continue;
    const o = st.tpOrig ??= { std: st.showStandardNotation, tab: st.showTablature, num: st.showNumbered };
    const want = jp === 'off' ? o
      : jp === 'only' ? { std: false, tab: false, num: true }
      : { std: o.std && mode !== 'tab', tab: o.tab && mode !== 'score', num: true };
    if (jp === 'add' && !want.std && !want.tab) want.std = true; // never leave the staff with jianpu alone in 'add'
    if (st.showStandardNotation !== want.std || st.showTablature !== want.tab || st.showNumbered !== want.num) {
      st.showStandardNotation = want.std; st.showTablature = want.tab; st.showNumbered = want.num; changed = true;
    }
  }
  return changed;
}
function applyStaveProfile(rerender = true) {
  // drum tracks have no tab, so they always show their drum staff; with jianpu the staff flags decide (see above)
  const drums = !!S.score?.tracks[S.trackIdx]?.staves[0]?.isPercussion;
  const want = drums || jianpuMode() !== 'off' ? alphaTab.StaveProfile.Default : staveProfileFor(staffMode());
  const flagsChanged = applyStaffFlags() | applyMultiRest(false);
  // in 'only' the jianpu marks draw the fermata in the bowing row (jianpu.js), so alphaTab's own is hidden
  const els = S.api.settings.notation.elements, NE = alphaTab.NotationElement.EffectFermata;
  const fermata = jianpuMode() !== 'only', fermataChanged = (els.get(NE) ?? true) !== fermata;
  if (fermataChanged) els.set(NE, fermata);
  const profileChanged = S.api.settings.display.staveProfile !== want;
  if (profileChanged) S.api.settings.display.staveProfile = want;
  if (profileChanged || fermataChanged) S.api.updateSettings();
  if (rerender && S.score && (profileChanged || flagsChanged || fermataChanged)) S.api.render();
  syncViewUi();
}
function setJianpuMode(m) {
  if (!S.song || S.kind !== 'tab') return;
  S.song.prefs.jianpu = m; saveSong(); applyStaveProfile();
}
/* Join empty bars (View, kept per song in prefs.joinRests; on unless the song turned it off): a run of bars where
   the shown part rests is drawn as one bar with a count (alphaTab's multi-bar rest). Only the drawing changes:
   playback, bar numbers and labels don't. Off while editing, so each bar can be clicked. Returns true if it changed. */
function joinRestsOn() { return S.kind === 'tab' && !!S.song && S.song.prefs?.joinRests !== false; }
function applyMultiRest(render = true) {
  const ss = S.score?.stylesheet; if (!ss) return false;
  const on = joinRestsOn() && !S.emode;
  const cur = ss.perTrackMultiBarRest, isOn = !!cur?.has(S.trackIdx) && cur.size === 1;
  if (on === isOn && (on || !cur?.size)) return false;
  ss.perTrackMultiBarRest = on ? new Set([S.trackIdx]) : null;
  if (render) S.api.render();
  return true;
}
function toggleJoinRests() {
  if (!S.song || S.kind !== 'tab') return;
  S.song.prefs.joinRests = !joinRestsOn(); saveSong(); applyMultiRest(); syncViewUi();
  toast(joinRestsOn() ? 'Empty bars joined (the drawing only; it plays the same)' : 'Every bar shown');
}
function cycleJianpuMode() {
  if (!S.song || S.kind !== 'tab') return;
  const m = JIANPU_MODES[(JIANPU_MODES.indexOf(jianpuMode()) + 1) % 3]; setJianpuMode(m);
  toast(JIANPU_NAMES[m]);
}
function setStaffMode(m) {
  if (!trackHasTab()) { toast('This part has no tab, so it is shown as notation'); syncViewUi(); return; }
  if (S.song && S.kind === 'tab') { S.song.prefs.staff = m; saveSong(); } else Prefs.set('staff', m);
  applyStaveProfile();
}
function setDefaultStaffMode(m) { Prefs.set('staff', m); applyStaveProfile(); }
function cycleStaffMode() {
  if (!trackHasTab()) { toast('This part has no tab, so it is shown as notation'); return; }
  const m = STAFF_MODES[(STAFF_MODES.indexOf(staffMode()) + 1) % 3]; setStaffMode(m);
  toast(STAFF_NAMES[m]);
}
/* Play cursor: 'note' (moving line plus a faint tint on the bar, alphaTab's own cursor), 'bar' (only the tint)
   or 'off' (nothing; Follow still scrolls). Kept per song in prefs.cursor; the look is CSS on body.cursor-*. */
const CURSOR_MODES = ['note', 'bar', 'off'];
const CURSOR_NAMES = { note: 'Play cursor: note', bar: 'Play cursor: whole bar', off: 'Play cursor: off' };
function cursorMode() { const m = S.kind === 'tab' ? S.song?.prefs?.cursor : null; return CURSOR_MODES.includes(m) ? m : 'note'; }
function setCursorMode(m) {
  if (!S.song || S.kind !== 'tab') return;
  S.song.prefs.cursor = m; saveSong(); syncViewUi();
}
/* alphaTab's Follow scroll is on only while the song plays. While paused it would also scroll to the play cursor each
   time the player reports its place again, as it does on the first click after the app opens (the click that lets
   the browser start the sound): the sheet jumped back to the cursor, often bar 1, away from where you had scrolled.
   Back to start and the seek bar bring the cursor into view themselves (showCursor). */
function applyFollow() {
  const mode = Prefs.get('follow', true) && S.playing ? alphaTab.ScrollMode.Continuous : alphaTab.ScrollMode.Off;
  if (S.api.settings.player.scrollMode === mode) return;
  S.api.settings.player.scrollMode = mode;
  S.api.updateSettings();
}
/* Call just before moving the cursor (Back to start, the seek bar). Once the player has stopped and taken the new
   place (it reports it a moment later), scroll to that bar if it isn't on screen. Only with Follow on. */
function showCursor() {
  if (!Prefs.get('follow', true) || S.kind !== 'tab') return;
  const from = S.api.tickPosition, t0 = performance.now();
  clearInterval(S.showCursorT);
  S.showCursorT = setInterval(() => {
    const tick = S.api.tickPosition, waited = performance.now() - t0;
    if ((S.playing && waited < 1000) || (tick === from && waited < 300)) return; // not there yet
    clearInterval(S.showCursorT);
    if (S.playing) return; // playing again: Follow does it
    const m = S.api.tickCache?.masterBars.find(m => tick >= m.start && tick < m.end);
    if (m) scrollToBar(m.masterBar.index, { ifHidden: true });
  }, 50);
}
function cycleCursorMode() {
  const m = CURSOR_MODES[(CURSOR_MODES.indexOf(cursorMode()) + 1) % 3]; setCursorMode(m);
  toast(CURSOR_NAMES[m]);
}
function toggleFollow() {
  const on = !Prefs.get('follow', true); Prefs.set('follow', on);
  applyFollow();
  if (S.kind === 'pdf') toast(on ? 'The page follows the recording' : 'Follow is off: scroll freely while it plays');
  else toast(on ? 'The sheet follows the cursor' : 'Follow is off: scroll freely while it plays');
  syncViewUi();
}
/* The theme picked: light, sepia, dark, navy, or auto (light or the night theme, from the computer's setting). */
const themeChoice = () => { try { return localStorage.getItem('tp-theme') || 'dark'; } catch { return 'dark'; } };
const nightTheme = () => { try { return localStorage.getItem('tp-autoDark') === 'navy' ? 'navy' : 'dark'; } catch { return 'dark'; } };
const resolveTheme = t => t === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? nightTheme() : 'light') : t;
function setTheme(t) {
  try { localStorage.setItem('tp-theme', t); } catch { }
  document.documentElement.dataset.theme = resolveTheme(t);
  applyLook(); syncViewUi(); // custom colours for this theme, and the sheet redrawn in its colours
  document.dispatchEvent(new Event('tp-theme')); // an open Settings tab shows the new theme's colours
}
function setNightTheme(t) { try { localStorage.setItem('tp-autoDark', t); } catch { } if (themeChoice() === 'auto') setTheme('auto'); }
function togglePdfTint() { Prefs.set('pdfTint', !Prefs.get('pdfTint', true)); syncViewUi(); }
function syncViewUi() {
  const staff = staffMode(), follow = Prefs.get('follow', true), hasTab = trackHasTab(), def = defaultStaffMode();
  $$('#staffSeg button').forEach(b => {
    b.classList.toggle('on', b.dataset.staff === staff);
    b.disabled = !hasTab && b.dataset.staff !== 'score';
    b.title = b.disabled ? 'This part has no tab' : '';
  });
  $$('#staffDefSeg button').forEach(b => b.classList.toggle('on', b.dataset.staff === def));
  const jp = jianpuMode();
  $$('#jianpuSeg button').forEach(b => b.classList.toggle('on', b.dataset.jianpu === jp));
  const cursor = cursorMode();
  for (const m of CURSOR_MODES) document.body.classList.toggle('cursor-' + m, S.kind === 'tab' && m === cursor && m !== 'note');
  $$('#cursorSeg button').forEach(b => b.classList.toggle('on', b.dataset.cursor === cursor));
  const labels = Prefs.get('labels', true);
  $('#btnLabels').classList.toggle('on', labels); $('#btnLabels').textContent = labels ? 'On' : 'Off';
  const jr = joinRestsOn(); $('#btnJoinRests').classList.toggle('on', jr); $('#btnJoinRests').textContent = jr ? 'On' : 'Off';
  $('#btnFollow').classList.toggle('on', follow); $('#btnFollow').textContent = follow ? 'On' : 'Off';
  const ink = Prefs.get('ink', true);
  $('#btnInk').classList.toggle('on', ink); $('#btnInk').textContent = ink ? 'On' : 'Off';
  const sp = Prefs.get('lineSpace', 0);
  $('#spaceLabel').textContent = sp ? '+' + sp : 'Normal';
  $('#spaceLess').disabled = sp <= 0; $('#spaceMore').disabled = sp >= SPACE_MAX;
  $$('#themeSeg button').forEach(b => b.classList.toggle('on', b.dataset.t === themeChoice()));
  const tint = Prefs.get('pdfTint', true);
  document.documentElement.classList.toggle('pdf-plain', !tint);
  $('#btnPdfTint').classList.toggle('on', tint); $('#btnPdfTint').textContent = tint ? 'On' : 'Off';
  $('#sfName').textContent = S.sfName ? S.sfName : 'Built-in (small, basic sound)';
  $('#btnSfReset').hidden = !S.sfName;
}
async function loadSoundFontFile(file) {
  if (!/\.sf[23]$/i.test(file.name)) { toast('Pick a .sf2 or .sf3 soundfont file.', true); return; }
  const data = await file.arrayBuffer();
  S.sf = new Uint8Array(data); S.sfName = file.name;
  if (S.source === 'synth') S.api.loadSoundFont(S.sf);
  try { await DB.putKv('soundfont', { name: file.name, data }); toast(`Now using “${file.name}”`); }
  catch (e) { toast('Using it now, but it could not be saved for next time: ' + e.message, true); }
  syncViewUi();
}
async function useBuiltInSounds() {
  S.sf = S.sfBuiltIn; S.sfName = null;
  if (S.source === 'synth') S.api.loadSoundFont(S.sf);
  await DB.delKv('soundfont').catch(() => { });
  syncViewUi();
}
function showHelp(tab = null) {
  if (S.kind === 'pdf') { Pdf.showHelp(tab); return; }
  const groups = [
    ['Playing', [['Space', 'Play / pause'], ['Home', 'Back to the start (or loop start)'], ['[ and ]', 'Slower / faster by 5%']]],
    ['Your recording', [[', and .', 'Cursor 20 ms earlier / later from the bar playing now on (synced recording)'], ['Shift', '+ click a bar the moment it starts playing: it starts there now (snaps to the beat)']]],
    ['Practice', [['L', 'Loop on/off. With bars selected: loop those bars'], ['C', 'Count-in on/off (also before every loop repeat)'], ['M', 'Metronome on/off (also over a recording)']]],
    ['Bars & notes', [['N', 'Note on the selected bar'], ['Esc', 'Clear the selection'], ['E', 'Edit: click a note, change it from the bar under the sheet'], ['Tab', 'While editing: next tab (Notes, Fingering, Marks, Bars & key)'], ['1–7 · 0', 'Notes tab: change the note (jianpu digit) · make it a rest, then go on to the next note'], ['← → · ↑ ↓', 'While editing: next / previous note · octave up / down (Notes tab)'], ['Del', 'Notes tab: note → rest; on a rest, remove it'], ['S · L / T · A · .', 'Marks tab: slur · 拉 / 推 · accent · staccato'], ['Ctrl+Z / Ctrl+Y', 'While editing: undo / redo any change']]],
    ['Fingering', [['G', 'Edit on the Fingering tab: click a note, type a finger; each digit saves and jumps to the next note'], ['N / W · L / T', 'Erhu: 内 / 外 before the finger · 拉 / 推 bowing'], ['← →', 'Next / previous note'], ['Backspace', 'On a note without a label: back to the note before'], ['Del', 'Clear the label'], ['+', 'Right after a digit: also show the string and fret, or the note name'], ['Enter', 'Any other text as the label'], ['Ctrl+Z / Ctrl+Y', 'Undo / redo labels, bar notes, sections and highlights (when not editing)']]],
    ['View & files', [['T', 'Staff: tab → both → notation'], ['J', 'Jianpu: off → added line → jianpu only'],['B', 'Play cursor: note → whole bar → off'], ['D', 'Drawing on/off (Ctrl+Z / Ctrl+Y: undo, redo)'], ['F', 'Follow cursor on/off'], ['Ctrl+P', 'Print or save as PDF'], ['Ctrl+O', 'Open a file'], ['?', 'Guide and shortcuts']]],
  ];
  const group = ([title, rows]) => h('div', {}, h('h4', {}, title),
    h('div', { class: 'keys' }, rows.flatMap(([k, d]) => [h('span', {}, h('kbd', {}, k)), h('span', {}, d)])));
  openHelp([
    h('div', { class: 'help-cols' }, h('div', {}, groups.slice(0, 3).map(group)), h('div', {}, groups.slice(3).map(group))),
    h('p', { class: 'small muted', style: 'margin-top:12px' }, 'Mouse: click a bar to select it, drag across bars to select several. Click a section label to loop it. While Loop is on, dragging across bars loops those bars instead. Click a bar note under the sheet to edit it. In the Notation and Both views, hover over a note to see its string and fret.'),
  ], null, tab);
}

/* ------------------------------------------------------------------ */
/* Sound source: synth, metronome clicks only, or recording            */
/* ------------------------------------------------------------------ */
function switchPlayerMode(mode) {
  const api = S.api, at = alphaTab;
  S.source = mode;
  api.settings.player.playerMode = mode === 'audio' ? at.PlayerMode.EnabledBackingTrack : at.PlayerMode.EnabledSynthesizer;
  api.updateSettings();
  if (mode === 'synth') api.loadSoundFont(S.sf);
}
async function setSource(mode, initial = false) {
  const api = S.api, rec = S.song; if (!rec) return;
  if (mode !== 'audio' && S.source === 'synth' && rec.prefs.source !== mode && !initial) {
    // Synth <-> Metronome: the same engine with its sound on or off, so it can change while playing
    rec.prefs.source = mode; saveSong(); applyPlayerPrefs(); runMetro();
    return;
  }
  cancelCountIn(); if (S.playing) api.stop();
  setReady(false);
  if (mode === 'audio') {
    const a = await DB.getAudio(audioKey(rec)).catch(() => null);
    if (!a) {
      toast('No recording saved for this song yet.', true);
      rec.prefs.source = 'synth'; saveSong();
      if (initial) { switchPlayerMode('synth'); api.renderScore(S.score, [S.trackIdx]); }
      syncTransportUi(); return;
    }
    const bt = new alphaTab.model.BackingTrack();
    bt.rawAudioFile = new Uint8Array(a.data);
    S.score.backingTrack = bt;
    applyRepeatSkips(rec.sync?.skips || []); // repeats this recording plays only once
    applySyncPoints();
    switchPlayerMode('audio');
  } else {
    S.score.backingTrack = undefined;
    applyRepeatSkips([]);
    switchPlayerMode('synth');
  }
  rec.prefs.source = mode; saveSong();
  if (initial) api.renderScore(S.score, [S.trackIdx]);
  else api.loadMidiForScore();
  syncTransportUi();
}
/* Start or stop the clicks to match the settings, also in the middle of playing. */
function runMetro() {
  if (metroOn() && S.playing) { RecMetro.report(S.api.timePosition, true); RecMetro.start(); } else if (!metroOn()) RecMetro.stop();
  if (!$('#tempoPop').hidden) renderMetroPop();
}
function applySyncPoints() {
  S.score.applyFlatSyncPoints(effectiveSyncPoints());
}
/* The sync points actually used for playback: the taps, plus (if "keep tapped tempo" is on)
   one extra point at the very end of the song, extrapolated from the tempo of the last taps. */
function effectiveSyncPoints() {
  const sync = S.song.sync || {}, pts = sync.points || [];
  if (!pts.length) return [{ barIndex: 0, barOccurence: 0, barPosition: 0, millisecondOffset: 0 }];
  if (sync.fit === false || pts.length < 2) return pts;
  let tl;
  try { tl = playbackTimeline(); } catch (e) { console.warn(e); return pts; }
  const at = p => tl.find(x => x.index === p.barIndex && x.occ === p.barOccurence);
  const last = pts[pts.length - 1], lastT = at(last), end = tl[tl.length - 1];
  if (!lastT || lastT === end) return pts;
  const first = pts[Math.max(0, pts.length - 9)], firstT = at(first);
  if (!firstT || lastT.startMs <= firstT.startMs) return pts;
  const ratio = (last.millisecondOffset - first.millisecondOffset) / (lastT.startMs - firstT.startMs);
  if (!(ratio > 0.25 && ratio < 4)) return pts;
  return [...pts, { barIndex: end.index, barOccurence: end.occ, barPosition: 1, millisecondOffset: Math.round(last.millisecondOffset + (end.endMs - lastT.startMs) * ratio) }];
}
/* Fixing the sync while practising, without opening the Sync window: with a synced recording, `,` and `.`
   move the cursor 20 ms earlier / later from the bar playing now on, and Shift+click on a bar while it plays
   says "this bar starts now". Every change is saved at once and can be undone in the Sync window's history. */
const LiveSync = { el: null, bar: -1, total: 0, timer: 0 };
function liveSyncPoints() {
  const pts = S.song?.sync?.points;
  return S.kind === 'tab' && S.source === 'audio' && recAudio() && pts?.length ? pts : null;
}
function liveSyncSay(msg) {
  clearTimeout(LiveSync.timer);
  if (!LiveSync.el?.isConnected) { LiveSync.el = h('div', { class: 'toast' }); $('#toasts').append(LiveSync.el); }
  LiveSync.el.textContent = msg;
  LiveSync.timer = setTimeout(() => { LiveSync.el?.remove(); LiveSync.el = null; LiveSync.bar = -1; LiveSync.total = 0; }, 2800);
}
function liveSyncApply() {
  // alphaTab keeps the cursor's place in the tab and moves the recording to match: put the recording back,
  // so the music plays on without a jump and the cursor moves instead
  const el = recAudio(), t = el?.currentTime;
  saveSong(); applySyncPoints(); S.api.updateSyncPoints?.(); S.beatMap = null;
  if (el && t != null) el.currentTime = t;
}
/* Shift the point at index k and every later one by ms, keeping each bar at least 50 ms after the one before. */
function liveSyncShift(pts, k, ms) {
  const prev = k > 0 ? pts[k - 1].millisecondOffset : -Infinity;
  if (pts[k].millisecondOffset + ms < Math.max(0, prev + 50)) return false;
  for (let i = k; i < pts.length; i++) pts[i].millisecondOffset += ms;
  return true;
}
function nudgeSync(ms) {
  const pts = liveSyncPoints();
  if (!pts) { if (S.source === 'audio') toast('Sync the recording first (Sound ▾ → Sync…), then , and . fine-tune it as it plays.'); return; }
  const t = recAudio().currentTime * 1000;
  let k = 0; while (k + 1 < pts.length && pts[k + 1].millisecondOffset <= t) k++;
  if (!liveSyncShift(pts, k, ms)) { liveSyncSay(`Bar ${pts[k].barIndex + 1} can't start any earlier.`); return; }
  if (LiveSync.bar !== k) { LiveSync.bar = k; LiveSync.total = 0; }
  LiveSync.total += ms;
  liveSyncApply();
  const tot = LiveSync.total, word = tot < 0 ? 'earlier' : 'later';
  liveSyncSay(tot ? `Cursor ${Math.abs(tot)} ms ${word} from bar ${pts[k].barIndex + 1} on (saved). , earlier · . later` : `Back where it was from bar ${pts[k].barIndex + 1}.`);
}
/* The recording's note attacks, for snapping Shift+click onto the beat. Read once per recording, the first time
   Shift is pressed while it plays; returns them, or a promise while they are still being read. */
const RecOnsets = { key: null, on: null, busy: null };
function recordingOnsets() {
  const key = audioKey();
  if (RecOnsets.key === key) return RecOnsets.on || RecOnsets.busy;
  RecOnsets.key = key; RecOnsets.on = null;
  return RecOnsets.busy = (async () => {
    const a = await DB.getAudio(key);
    const buf = await new OfflineAudioContext(1, 1, 11025).decodeAudioData(a.data.slice(0));
    const n = buf.length, ch = buf.numberOfChannels, data = new Float32Array(n);
    for (let c = 0; c < ch; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) data[i] += d[i] / ch; }
    const on = onsetEnvelope(data, buf.sampleRate);
    if (RecOnsets.key === key) RecOnsets.on = on;
    return on;
  })().catch(err => { console.warn(err); return null; });
}
/* A click comes a little after the beat you heard (reaction time): the strongest note attack in the 0.35 s before
   the click (or just after it), else the click itself. Seconds. */
function snapClick(on, t) {
  const a = Math.max(1, on.frame(t - 0.35)), b = Math.min(on.n - 2, on.frame(t + 0.05));
  let best = -1, bv = on.strong * 0.5;
  for (let i = a; i <= b; i++) if (on.env[i] > bv && on.env[i] >= on.env[i - 1] && on.env[i] >= on.env[i + 1]) { bv = on.env[i]; best = i; }
  return best < 0 ? t : on.time(best);
}
/* Shift+click while the recording plays: the clicked bar starts at this moment of the recording. */
function barStartsNow(e) {
  if (!e.shiftKey || e.button !== 0 || !S.playing || S.emode || Ink.on) return;
  const pts = liveSyncPoints(), bl = S.api.boundsLookup; if (!pts || !bl) return;
  const r = $('#at').getBoundingClientRect(), beat = beatAtPos(bl, e.clientX - r.left, e.clientY - r.top);
  if (!beat) return;
  e.preventDefault(); e.stopPropagation(); // keep alphaTab from jumping the playback to the clicked bar
  const idx = beat.voice.bar.index, t = recAudio().currentTime * 1000;
  let k = -1;
  pts.forEach((p, i) => { if (p.barIndex === idx && (k < 0 || Math.abs(p.millisecondOffset - t) < Math.abs(pts[k].millisecondOffset - t))) k = i; });
  if (k < 0) { liveSyncSay(`Bar ${idx + 1} has no sync mark. Use , and . to move the cursor instead.`); return; }
  const on = recordingOnsets(), ready = on && !(on instanceof Promise);
  const at = ready ? Math.round(snapClick(on, t / 1000) * 1000) : Math.round(t);
  const ms = at - pts[k].millisecondOffset;
  if (!liveSyncShift(pts, k, ms)) { liveSyncSay(`Bar ${idx + 1} can't start before bar ${pts[k - 1].barIndex + 1}.`); return; }
  LiveSync.bar = k; LiveSync.total = 0;
  liveSyncApply();
  const say = (when, moved, snapped) => liveSyncSay(`Bar ${idx + 1} now starts at ${fmtTimeFine(when / 1000)}${snapped ? ', on the beat' : ''} (${Math.abs(moved) < 1000 ? `${moved < 0 ? '−' : '+'}${Math.abs(moved)} ms` : `${moved < 0 ? '−' : '+'}${(Math.abs(moved) / 1000).toFixed(2)} s`}; later bars too). , and . fine-tune it.`);
  say(at, ms, ready && at !== Math.round(t));
  // the attacks were still being read: snap it once they are, unless the marker was changed again meanwhile
  if (!ready && on) on.then(o => {
    if (!o || pts !== S.song?.sync?.points || pts[k].millisecondOffset !== at) return;
    const at2 = Math.round(snapClick(o, at / 1000) * 1000);
    if (at2 === at || !liveSyncShift(pts, k, at2 - at)) return;
    liveSyncApply(); say(at2, ms + at2 - at, true);
  });
}
/* Every bar in the order it is played (repeats unrolled), with its start/end time at the tab's own tempo. */
function playbackTimeline() {
  const mf = new alphaTab.midi.MidiFile();
  const gen = new alphaTab.midi.MidiFileGenerator(S.score, S.api.settings, new alphaTab.midi.AlphaSynthMidiFileHandler(mf));
  gen.generate();
  const out = [], occ = {};
  let ms = 0, tempo = S.score.tempo || 120;
  for (const m of gen.tickLookup.masterBars) {
    const i = m.masterBar.index; occ[i] = (occ[i] ?? -1) + 1;
    const startMs = ms; let cur = m.start;
    for (const c of m.tempoChanges || []) {
      if (c.tick > cur) { ms += (c.tick - cur) * 60000 / (tempo * 960); cur = c.tick; }
      tempo = c.tempo;
    }
    ms += (m.end - cur) * 60000 / (tempo * 960);
    out.push({ index: i, occ: occ[i], startMs, endMs: ms, startTick: m.start, endTick: m.end });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Transport UI                                                        */
/* ------------------------------------------------------------------ */
function updateTime(cur, end) {
  $('#timeLabel').textContent = `${fmtTime(cur)} / ${fmtTime(end)}`;
  $('#seek').value = end > 0 ? Math.round(cur / end * 1000) : 0;
}
function syncTransportUi() {
  if (S.kind === 'pdf') { $('#recMenu').hidden = true; Pdf.syncUi(); return; } // PDF mode hides the recording name (CSS)
  const p = S.song?.prefs;
  const speed = p?.speed ?? 100;
  S.bpmShown = null; updateBpm();
  $('#speedRange').value = speed; $('#speedVal').textContent = speed + '%';
  $$('#speedChips button').forEach(b => b.classList.toggle('on', +b.dataset.v === speed));
  $('#btnLoop').classList.toggle('on', !!p?.loop);
  $('#loopLabel').textContent = p?.loop ? (p.loopRange ? barName(p.loopRange.start, p.loopRange.end) : 'Whole song') : 'Loop';
  $('#btnLoop').title = p?.loop
    ? `Looping ${p.loopRange ? barName(p.loopRange.start, p.loopRange.end).toLowerCase() : 'the whole song'}. Select other bars and press L to loop those instead, or press L to stop.`
    : (S.sel ? `Loop ${barName(S.sel.start, S.sel.end).toLowerCase()} (L)` : 'Loop the whole song, or select bars first to loop just those (L)');
  $('#btnCountIn').classList.toggle('on', !!p?.countIn);
  $('#btnMetro').classList.toggle('on', metroOn() || Solo.running);
  // the Sound button names what you hear; its menu switches, adds and lines up recordings
  const cur = activeRecording(), rec = S.source === 'audio' && cur;
  const unsynced = !!rec && !S.song?.sync?.points?.length;
  $('#soundName').textContent = rec ? recLabel(cur.name) : clickOnly() ? 'Metronome' : 'Synth';
  $('#btnSound').classList.toggle('unsynced', unsynced); // the orange dot: not lined up with the tab yet
  $('#btnSound').title = rec ? `Playing your recording “${recLabel(cur.name)}”${unsynced ? ' (not synced yet: Sync… in this menu lines it up)' : ''}. Switch to the synth, pick another recording, add one, or Sync…`
    : clickOnly() ? 'Playing metronome clicks only. Switch to the synth or a recording to hear the music'
    : cur ? 'Playing the built-in instruments. Switch to your recording, add another, or Sync…' : 'Playing the built-in instruments. Add a recording of the song to play along with';
  if (!$('#recMenu').hidden) renderRecMenu();
  const isAudio = S.source === 'audio', none = !S.song;
  $('#btnCountIn').disabled = none; $('#btnMetro').disabled = false; // (the standalone metronome works without a song)
  $('#btnLoop').disabled = none; $('#btnSpeed').disabled = none;
  $('#btnCountIn').title = `One bar of clicks before playing${isAudio ? ', at the recording’s tempo,' : ''} and before every loop repeat (C)`;
  $('#btnMetro').title = clickOnly() ? 'Click sound, clicks between beats and volume' : isAudio ? 'Metronome click over the recording, on the synced beats (M)' : 'Metronome click while playing (M)';
}
/* The tempo written in the score at the start of a bar (quarter notes per minute). */
function tabTempoAt(bar) {
  const mbs = S.score?.masterBars; if (!mbs?.length) return 0;
  if (S.tempoCache?.score !== S.score) {
    let t = S.score.tempo || 120;
    const at = mbs.map(mb => {
      const a = mb.tempoAutomations || [], start = a.length && a[0].ratioPosition === 0 ? a[0].value : t;
      for (const x of a) t = x.value;
      return start;
    });
    S.tempoCache = { score: S.score, at };
  }
  return S.tempoCache.at[clamp(bar, 0, mbs.length - 1)];
}
/* The tempo you hear now, in BPM: the score's tempo at the bar playing (with a synced recording, how fast the
   recording actually plays that bar), times the speed. speed = null: at 100%. */
function currentBpm(speed = S.song?.prefs.speed ?? 100) {
  if (S.kind !== 'tab' || !S.score) return 0;
  let tl; try { tl = timelineCached(); } catch { return 0; }
  if (!tl.length) return 0;
  const tick = S.curTick || 0;
  let k = tl.findIndex(b => tick < b.endTick); if (k < 0) k = tl.length - 1;
  let bpm = tabTempoAt(tl[k].index);
  if (S.source === 'audio' && (S.song.sync?.points?.length || 0) >= 2) {
    const b = recordingBeats().bars[k], rec = b ? b.a1 - b.a0 : 0, tab = (tl[k].endMs - tl[k].startMs) / 1000;
    if (rec > 0 && tab > 0) bpm *= tab / rec;
  }
  return bpm * (speed ?? 100) / 100;
}
/* Speed and Metronome show the tempo you hear (updated as the tempo changes while playing). */
function updateBpm() {
  if (S.kind !== 'tab') return;
  const own = Solo.running ? Solo.state().bpm : 0; // the standalone metronome is clicking: its tempo on the button
  if (!S.song) { S.bpmShown = null; $('#btnMetro').innerHTML = `<span class="long">Metronome${own ? ` ♩=${own}` : ''}</span><span class="short">♩</span>`; return; }
  const speed = S.song.prefs.speed ?? 100, bpm = Math.round(currentBpm(speed));
  const key = speed + '|' + bpm + '|' + own;
  if (S.bpmShown === key) return;
  S.bpmShown = key;
  const q = bpm ? ` ♩=${bpm}` : '';
  $('#btnSpeed').innerHTML = `<span class="long">Speed </span>${speed}%` + (bpm ? `<span class="long bpm"> ·${q}</span>` : '');
  $('#btnMetro').innerHTML = `<span class="long">Metronome${own ? ` ♩=${own}` : q}</span><span class="short">♩</span>`;
  const inp = $('#speedBpm'); if (inp && document.activeElement !== inp) inp.value = bpm || '';
}
/* Type a tempo in the speed popup: the speed that plays the current bar at that BPM. */
function setBpm(v) {
  const base = currentBpm(100);
  if (!(v > 0) || !base) return;
  setSpeed(v / base * 100, true);
  const got = Math.round(currentBpm());
  if (got !== Math.round(v)) toast(`Speed goes from 25% to 150%: closest is ♩=${got}.`);
}
function setSpeed(v, exact = false) {
  if (!S.song) return;
  if (S.kind === 'pdf') { Pdf.setSpeed(v); return; }
  v = clamp(exact ? Math.round(v) : Math.round(v / 5) * 5, 25, 150);
  S.song.prefs.speed = v; S.api.playbackSpeed = v / 100; saveSong(); syncTransportUi();
}
function togglePref(key) {
  if (!S.song) return;
  const p = S.song.prefs;
  if (key === 'metronome' && clickOnly()) { toast('Only the metronome is playing. Pick Synth or a recording in the Sound menu to hear the music.'); return; }
  p[key] = !p[key];
  if (S.kind === 'pdf') { saveSong(); syncTransportUi(); return; }
  if (key === 'countIn') { if (!p.countIn) cancelCountIn(); applyLoop(); }
  if (key === 'metronome') runMetro();
  saveSong(); syncTransportUi();
}

/* ------------------------------------------------------------------ */
/* Selection & annotations                                             */
/* ------------------------------------------------------------------ */
/* Playback ticks covering bars start..end (first time through), from the played-bar lookup. */
function barTicks(start, end) {
  const list = S.api.tickCache?.masterBars; if (!list) return null;
  const k1 = list.findIndex(m => m.masterBar.index === start); if (k1 < 0) return null;
  let k2 = -1;
  for (let k = k1; k < list.length; k++) if (list[k].masterBar.index === end) { k2 = k; break; }
  if (k2 < 0) return null;
  return { startTick: list[k1].start, endTick: list[k2].end };
}
/* Loop model: the loop range lives in song.prefs.loopRange (null = whole song) and is only
   applied while Loop is on. The selection (S.sel) is separate: it is what notes/colours/sections act on. */
function applyLoop() {
  const api = S.api, p = S.song?.prefs; if (!api || !p || !S.score) return;
  api.isLooping = !!p.loop && !p.countIn; // with Count-in on, loopRepeatWithCountIn() restarts each repeat
  const r = p.loop ? p.loopRange : null;
  // alphaTab's own range highlight is not used (it breaks when switching tracks); the overlay draws the loop band.
  api.clearPlaybackRangeHighlight?.();
  const ticks = r && r.end < S.score.masterBars.length ? barTicks(r.start, r.end) : null;
  api.playbackRange = ticks;
  syncTransportUi(); drawOverlay();
}
function setLoop(on, range) {
  if (!S.song) return;
  const p = S.song.prefs;
  p.loop = on;
  if (range !== undefined) p.loopRange = range ? { start: range.start, end: range.end } : null;
  saveSong(); applyLoop();
}
function loopButton() {
  if (!S.song) return;
  if (S.kind === 'pdf') { Pdf.loopButton(); return; }
  const p = S.song.prefs, sel = S.sel;
  const same = sel && p.loopRange && p.loopRange.start === sel.start && p.loopRange.end === sel.end;
  if (!p.loop) setLoop(true, sel || null);
  else if (sel && !same) setLoop(true, sel);
  else setLoop(false);
}

function seekToBar(i) {
  const m = S.api.tickCache?.masterBars.find(m => m.masterBar.index === i);
  if (m) S.api.tickPosition = m.start;
}
function setSelection(start, end, { loop = false, seek = false } = {}) {
  if (!S.score) return;
  S.sel = { start, end };
  if (loop) setLoop(true, S.sel);
  if (seek) seekToBar(start);
  renderSelection(); drawOverlay(); syncTransportUi();
}
function clearSelection() {
  if (S.kind === 'pdf') { Pdf.clearSelection(); return; }
  S.sel = null;
  renderSelection(); drawOverlay(); syncTransportUi();
}
const barName = (s, e) => s === e ? `Bar ${s + 1}` : `Bars ${s + 1}–${e + 1}`;
/* In fingering or drawing mode, the panel's top card shows that mode's tips instead of the bar selection. */
function modeHint() {
  const m = Ink.on && S.song ? 'draw' : S.emode ? 'edit' : null;
  $('#selCard').classList.toggle('mode', !!m);
  if (!m) return false;
  $('#selCard').hidden = false; // a mode's tips always show
  $('#selLabel').textContent = m === 'draw' ? 'Drawing' : 'Editing';
  $('#selHint').hidden = false;
  if (m === 'edit') {
    $('#selHint').replaceChildren('Click a note, then use the bar under the sheet. Its tabs: Notes (the note, its length, adding and deleting), Fingering (labels and bowing), Marks (dynamics, slurs, articulations, words) and Bars & key (1 = ?, time, bars, repeats). Tab switches between them. Shift+click a later note to pick a run. Ctrl+Z undoes. Press Done, E or Esc when finished.',
      ...(S.song?.fileOrig ? [h('br'), h('button', { class: 'linkbtn', onclick: editRestoreOriginal }, 'Go back to the original file')] : []));
    $('#selClear').hidden = true;
    return true;
  }
  $('#selHint').textContent = 'Draw with a pen or the mouse; the tools are in the bar at the left of the sheet. Ctrl+Z undoes, Ctrl+Y redoes. Press D or ✓ when done.';
  $('#selClear').hidden = true;
  return true;
}
/* The "Click a bar to select it" card is a first-time tip: after your first selection it only shows what is selected. */
function selTipSeen(has) {
  if (has && !Prefs.get('selTipSeen', false)) Prefs.set('selTipSeen', true);
  $('#selCard').hidden = !has && Prefs.get('selTipSeen', false);
}
function renderSelection() {
  if (modeHint()) return;
  if (S.kind === 'pdf') { Pdf.renderSelection(); return; }
  const has = !!S.sel;
  $('#selHint').textContent = 'Drag across bars to select several. A toolbar appears right above them.';
  $('#selLabel').textContent = has ? barName(S.sel.start, S.sel.end) + ' selected' : 'Click a bar to select it';
  $('#selHint').hidden = has; $('#selClear').hidden = !has;
  selTipSeen(has);
}
/* Ctrl+Z / Ctrl+Y: undo or redo the last change to labels, bar notes, sections or highlights, and redraw. */
function undoMarks(redo = false) {
  if (S.fedit) S.fedit = null; // a label box open for one edit closes (digits typed in it are already saved)
  const r = stepHistory(redo);
  if (!r) { toast(redo ? 'Nothing to redo' : 'Nothing to undo'); return; }
  if (S.kind === 'pdf') { Pdf.clearSelection(); Pdf.draw(); Pdf.renderPanel(); }
  else {
    if (S.sel && S.sel.end >= (S.score?.masterBars.length || 0)) S.sel = null;
    ensureLabelSpace(); drawOverlay(); renderPanel(); renderSelection();
  }
  refreshLibraryList();
  toast(`${redo ? 'Redid' : 'Undid'} ${r.what} change · Ctrl+${redo ? 'Z undoes' : 'Y redoes'} it`);
}
async function addOrEditNote(bar) {
  const rec = S.song; const existing = rec.notes.find(n => n.bar === bar);
  const v = await askText({ title: existing ? `Note on bar ${bar + 1}` : `Add a note to bar ${bar + 1}`, label: 'Ctrl+Enter to save', value: existing?.text || '', multiline: true, deleteText: existing ? 'Delete note' : null });
  if (v == null) return;
  if (v === '\u0000delete' || v === '') { rec.notes = rec.notes.filter(n => n !== existing); }
  else if (existing) existing.text = v;
  else rec.notes.push({ id: uid(), bar, text: v });
  rec.notes.sort((a, b) => a.bar - b.bar);
  saveSong(); renderPanel(); renderSelection(); drawOverlay(); ensureLabelSpace();
}
function setHighlight(color) {
  if (S.kind === 'pdf') { Pdf.highlight(color); return; }
  if (!S.sel) return;
  for (let i = S.sel.start; i <= S.sel.end; i++) { if (color) S.song.highlights[i] = color; else delete S.song.highlights[i]; }
  saveSong(); drawOverlay();
}
async function addSection() {
  if (S.kind === 'pdf') { Pdf.addSection(); return; }
  if (!S.sel) return;
  const rec = S.song;
  const name = await askText({ title: `Name ${barName(S.sel.start, S.sel.end).toLowerCase()}`, value: `Section ${rec.sections.length + 1}`, okText: 'Add section' });
  if (!name || name === '\u0000delete') return;
  rec.sections.push({ id: uid(), name, start: S.sel.start, end: S.sel.end, color: SECTION_COLORS[rec.sections.length % SECTION_COLORS.length] });
  rec.sections.sort((a, b) => a.start - b.start);
  saveSong(); renderPanel(); drawOverlay();
}
function playSection(sec) {
  setSelection(sec.start, sec.end, { loop: true, seek: true });
  scrollToBar(sec.start);
}
function scrollToBar(i, { ifHidden = false } = {}) {
  const bl = S.api.boundsLookup; if (!bl) return;
  for (const sys of bl.staffSystems) for (const mb of sys.bars) if (mb.index === i) {
    const sc = $('#sheetScroll');
    const atTop = $('#at').getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop;
    const y = atTop + mb.visualBounds.y;
    if (ifHidden && y >= sc.scrollTop && y + mb.visualBounds.h <= sc.scrollTop + sc.clientHeight) return;
    sc.scrollTo({ top: y - 70, behavior: 'smooth' });
    return;
  }
}

/* ------------------------------------------------------------------ */
/* Overlay on the sheet: highlights, selection, sections, note markers */
/* ------------------------------------------------------------------ */
function drawOverlay() {
  if (S.kind === 'pdf') return;
  const host = $('#at'); if (!host || !S.song || !S.api?.boundsLookup) return;
  let ov = $('.ov', host);
  if (!ov) {
    ov = h('div', { class: 'ov' }); host.append(ov);
    ov.addEventListener('mousedown', editClick);
  }
  ov.innerHTML = '';
  ov.classList.toggle('emode', !!S.emode);
  drawJianpuMarks(ov); // slurs, bowing and articulations on the jianpu line (jianpu.js)
  const bl = S.api.boundsLookup;
  const rec = S.song;
  const showLabels = showLabelsNow(), lsc = S.api.settings.display.scale;
  ov.style.setProperty('--ls', lsc);
  const fingRow = showLabels && hasFingers() && !labelsAboveStaff(); // a row of labels under the line
  // the label row and bar notes sit under the lowest thing drawn on each line
  const sysBottom = new Map();
  for (const sys of bl.staffSystems) { let b = 0; for (const mb of sys.bars) b = Math.max(b, mb.visualBounds.y + mb.visualBounds.h); sysBottom.set(sys, b); }
  const secStart = new Map(rec.sections.map(s => [s.start, s]));
  const notesByBar = new Map(rec.notes.map(n => [n.bar, n]));
  let selBox = null;
  const loopR = rec.prefs.loop ? rec.prefs.loopRange : null;
  bl.staffSystems.forEach((sys, sysIdx) => {
    const below = sysBottom.get(sys);
    for (const mb of sys.bars) {
      const i = mb.index, r = mb.visualBounds;
      const box = (cls, extra = '') => h('div', { class: cls, style: `left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px;${extra}` });
      const col = rec.highlights[i];
      if (col) ov.append(box('hl', `background:color-mix(in srgb,${col} var(--hl-a,25%),transparent)`));
      if (loopR && i >= loopR.start && i <= loopR.end) ov.append(box('loopband'));
      if (S.sel && i >= S.sel.start && i <= S.sel.end) { ov.append(box('sel')); if (i === S.sel.start) selBox = r; }
      for (const s of rec.sections) if (i >= s.start && i <= s.end)
        ov.append(h('div', { class: 'sec', style: `left:${r.x}px;top:${r.y - 6}px;width:${r.w}px;background:${s.color}` }));
      const s = secStart.get(i);
      if (s) {
        // On the first line the tuning text sits just above the staff, so lift the label clear of it.
        const lift = sysIdx === 0 ? 20 : 8;
        const tag = h('div', { class: 'sec-tag', style: `left:${r.x + 4}px;top:${r.y - lift}px;background:${s.color}`, title: 'Click to loop this section' }, s.name);
        stopAt(tag); tag.addEventListener('click', () => playSection(s));
        ov.append(tag);
      }
      const n = notesByBar.get(i);
      if (n && showLabels) {
        // dx / dy: where you dragged it, from its usual place under the bar (at zoom 100%), so it follows the bar
        const top = below + (fingRow ? 10 + labelRow() * Math.max(1, labelStack(lastStaff())) : 5) * lsc;
        const bn = h('div', { class: 'bar-note' + (n.dx || n.dy ? ' moved' : ''), style: `left:${r.x + 3 + (n.dx || 0) * lsc}px;top:${top + (n.dy || 0) * lsc}px;max-width:${Math.max(60, r.w - 6)}px;-webkit-line-clamp:${NOTE_LINES}`, title: 'Click to edit · drag to move' + (n.dx || n.dy ? ' · double-click to put it back' : '') }, n.text);
        stopAt(bn); noteDrag(bn, n, i, lsc);
        ov.append(bn);
      } else if (n) {
        const m = h('div', { class: 'note-mark', style: `left:${r.x + r.w - 22}px;top:${r.y - 18}px`, title: '' }, '✎');
        stopAt(m);
        m.addEventListener('mouseenter', e => Tip.show(n.text, e.clientX, e.clientY));
        m.addEventListener('mousemove', e => Tip.move(e.clientX, e.clientY));
        m.addEventListener('mouseleave', () => Tip.hide());
        m.addEventListener('click', () => { Tip.hide(); addOrEditNote(i); });
        ov.append(m);
      }
    }
  });
  // labels go under the staff their note is on; a chord's labels stack (the open box takes its own place in the stack)
  const bottoms = labelBottoms(bl);
  const shown = showLabels ? rec.fingers.filter(f => f.track === S.trackIdx && !(S.fedit && sameNote(f, S.fedit))) : [];
  const rows = labelRowsOf(S.fedit ? [...shown, S.fedit] : shown);
  for (const f of shown) {
    const p = fingerPos(f, bottoms, rows.get(f)); if (!p) continue;
    const el = h('div', { class: 'fing', style: `left:${p.x}px;top:${p.y}px`, title: S.emode ? 'Click to pick its note' : 'Click to change this label' }, ...fingerContent(f.text, p.note));
    // a click on a label edits it, also outside fingering mode (then just that one label)
    el.addEventListener('mousedown', e => {
      if (e.button !== 0 || Ink.on) return;
      e.preventDefault(); e.stopPropagation();
      if (S.emode) { const b = beatOf(f); if (b) { selectBeat(b, noteOf(b, f)); if (S.etab !== 'finger') setEditTab('finger'); else drawOverlay(); } return; } // editing: pick its note
      openFingerEdit(f, true);
    });
    ov.append(el);
  }
  if (S.fedit) {
    const p = fingerPos(S.fedit, bottoms, rows.get(S.fedit));
    if (p) {
      ov.append(...fingerEditBox(p));
      // focus the box now, not on the next frame, so keys typed quickly from note to note aren't lost
      const inp = $('.fing-edit', ov);
      inp.focus({ preventScroll: true }); inp.select();
      requestAnimationFrame(() => { if (inp.isConnected) inp.scrollIntoView({ block: 'nearest' }); });
    }
  }
  if (selBox && !S.emode) ov.append(floatingToolbar(selBox, host.clientWidth));
  drawNoteRing(ov); renderEditDock();
  // Size the room under each line to the tallest bar note actually drawn (the first layout only guesses).
  const bns = $$('.bar-note', ov);
  const measured = bns.length ? Math.ceil(Math.max(...bns.map(e => e.offsetHeight)) / lsc) : 0;
  if (measured !== S.notePx) { S.notePx = measured; setTimeout(() => ensureLabelSpace(), 0); }
}

/* Petaluma's time-signature digits are about twice the usual height, so after alphaTab draws them each pair
   (e.g. 2 over 4) is shrunk toward the staff's middle line. Runs after each render and when alphaTab adds lines lazily. */
const TIMESIG_SCALE = 0.6;
/* Text in the score that is just a web address (title, subtitle, a text mark) becomes a link: blue, underlined,
   opens in a new tab (the click handler is on #at, see the start of this file). */
const URL_TEXT = /^https?:\/\/\S+$/;
function linkifyScore() {
  for (const e of $$('#at .at-surface text:not(.score-link)')) {
    const t = e.textContent.trim().replace(/ /g, '');
    if (!URL_TEXT.test(t)) continue;
    e.classList.add('score-link'); e.dataset.href = t;
    // a bare address is long: draw it at 60% of alphaTab's size (it scales with zoom, since that size does)
    const px = parseFloat(getComputedStyle(e).fontSize); if (px) e.style.fontSize = (px * 0.6).toFixed(1) + 'px';
    const tip = document.createElementNS('http://www.w3.org/2000/svg', 'title'); tip.textContent = 'Open ' + t; e.append(tip);
  }
}
const isTimeSigText = s => !!s && [...s].every(c => { const k = c.charCodeAt(0); return k >= 0xE080 && k <= 0xE089; });
function shrinkTimeSigs() {
  if (!S.petaluma) return;
  const els = [...$$('#at .at-surface text')].filter(e => !e.dataset.ts && isTimeSigText(e.textContent));
  const items = [];
  for (const e of els) {
    const m = e.getScreenCTM(); if (!m || !m.d) continue;
    const w = e.getBBox().width;
    items.push({ e, x: m.e + m.a * w / 2, y: m.f, k: m.d, w }); // the digit's baseline sits at its group's origin
  }
  for (const a of items) {
    const mate = items.find(b => b !== a && Math.abs(b.x - a.x) < 12 && Math.abs(b.y - a.y) < 100 * a.k);
    if (!mate) continue;
    const o = ((a.y + mate.y) / 2 - a.y) / a.k, cx = a.w / 2;
    a.e.setAttribute('transform', `translate(${cx} ${o}) scale(${TIMESIG_SCALE}) translate(${-cx} ${-o})`);
    a.e.dataset.ts = '1';
  }
}
/* Hovering a note in the Notation or Both view shows its string and fret, e.g. "A string, fret 4". */
function noteHover(e) {
  if (e.target.closest?.('.note-mark, .bar-note, .float-bar, .sec-tag')) return; // those show their own tips
  if (S.kind !== 'tab' || !S.score || staffMode() === 'tab' || S.fedit || e.buttons) { Tip.hide(); return; }
  const bl = S.api.boundsLookup; if (!bl) return;
  const r = $('#at').getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  const beat = beatAtPos(bl, x, y);
  const note = beat?.notes.length ? bl.getNoteAtPos(beat, x, y) : null;
  if (!note || note.isPercussion || !(note.string > 0)) { Tip.hide(); return; }
  Tip.show(`${stringName(note)} string, fret ${note.fret}`, e.clientX, e.clientY);
}

/* Small toolbar that sits right above the selected bars. */
function floatingToolbar(r, hostW) {
  const sel = S.sel, single = sel.start === sel.end;
  const hasNote = single && S.song.notes.some(n => n.bar === sel.start);
  const p = S.song.prefs;
  const looping = p.loop && p.loopRange && p.loopRange.start === sel.start && p.loopRange.end === sel.end;
  const fb = h('div', { class: 'float-bar' },
    h('span', { class: 'fb-label' }, barName(sel.start, sel.end)),
    h('button', { class: 'btn', title: 'Add or edit a note (N)', onclick: () => addOrEditNote(sel.start) }, hasNote ? '✎ Edit note' : '✎ Note'),
    h('button', { class: 'btn', title: 'Name these bars as a section', onclick: addSection }, '⧉ Section'),
    h('button', { class: 'btn' + (looping ? ' toggle on' : ''), title: looping ? 'Stop looping (L)' : 'Loop these bars (L)', onclick: () => looping ? setLoop(false) : setSelection(sel.start, sel.end, { loop: true, seek: true }) }, looping ? '⟲ Looping' : '⟲ Loop'),
    h('span', { class: 'fb-sep' }),
    ...COLORS.map((c, k) => h('button', { class: 'sw', style: `background:${c.c}`, title: `Highlight: ${S.colorLabels[k]}`, onclick: () => setHighlight(c.c) })),
    h('button', { class: 'sw clear', title: 'Remove highlight', onclick: () => setHighlight(null) }, '✕'),
    h('span', { class: 'fb-sep' }),
    h('button', { class: 'mini', title: 'Close (Esc)', onclick: clearSelection }, '✕'));
  stopAt(fb);
  const W = 470; // approximate toolbar width, keeps it inside the sheet
  const top = r.y > 80 ? r.y - 74 : r.y + r.h + 8;
  fb.style.left = clamp(r.x, 4, Math.max(4, hostW - W)) + 'px';
  fb.style.top = top + 'px';
  return fb;
}
/* A bar note can be dragged anywhere; it keeps that spot relative to its bar. A click edits it, a double-click
   puts it back under the bar (so does dropping it near there). */
function noteDrag(el, n, bar, sc) {
  let st = null, moved = false, timer = 0;
  el.addEventListener('pointerdown', e => {
    if (e.button !== 0 || Ink.on) return;
    st = { x: e.clientX, y: e.clientY }; moved = false;
    el.setPointerCapture?.(e.pointerId);
  });
  el.addEventListener('pointermove', e => {
    if (!st) return;
    const dx = e.clientX - st.x, dy = e.clientY - st.y;
    if (!moved && Math.hypot(dx, dy) < 4) return;
    moved = true; el.classList.add('dragging'); el.style.transform = `translate(${dx}px,${dy}px)`;
  });
  el.addEventListener('pointerup', e => {
    const s = st; st = null; if (!s || !moved) return;
    let dx = (n.dx || 0) + (e.clientX - s.x) / sc, dy = (n.dy || 0) + (e.clientY - s.y) / sc;
    if (Math.hypot(dx, dy) < 10) dx = dy = 0; // dropped near its usual place: back home
    if (dx || dy) { n.dx = Math.round(dx); n.dy = Math.round(dy); } else { delete n.dx; delete n.dy; }
    saveSong(); drawOverlay();
  });
  el.addEventListener('pointercancel', () => { st = null; if (moved) drawOverlay(); });
  el.addEventListener('click', () => {
    if (moved) { moved = false; return; }
    clearTimeout(timer); timer = setTimeout(() => addOrEditNote(bar), 250); // wait: it may be a double-click
  });
  el.addEventListener('dblclick', () => {
    clearTimeout(timer);
    if (n.dx || n.dy) { delete n.dx; delete n.dy; saveSong(); drawOverlay(); }
    else addOrEditNote(bar);
  });
}
function stopAt(el) { for (const ev of ['mousedown', 'pointerdown', 'mouseup', 'pointerup', 'touchstart']) el.addEventListener(ev, e => e.stopPropagation()); }

/* ------------------------------------------------------------------ */
/* Right panel                                                         */
/* ------------------------------------------------------------------ */
function renderPanel() {
  if (S.kind === 'pdf') { Pdf.renderPanel(); return; }
  const rec = S.song;
  const sl = $('#sectionList'), nl = $('#noteList');
  if (rec?.sections.length) {
    sl.innerHTML = '';
    for (const s of rec.sections) {
      sl.append(h('div', { class: 'item', onclick: () => playSection(s), title: 'Click to loop this section' },
        h('span', { class: 'dot', style: `background:${s.color}` }),
        h('div', { class: 'grow' }, h('div', {}, s.name), h('div', { class: 'sub' }, barName(s.start, s.end))),
        h('div', { class: 'acts' },
          h('button', { class: 'mini', title: 'Rename', onclick: e => { e.stopPropagation(); renameSection(s); } }, '✎'),
          h('button', { class: 'mini', title: 'Delete', onclick: e => { e.stopPropagation(); deleteSection(s); } }, '✕'))));
    }
  } else sl.innerHTML = '<p class="muted small empty">Select some bars, then press <b>Section</b> to name them (e.g. “Verse 1”).</p>';

  if (rec?.notes.length) {
    nl.innerHTML = '';
    for (const n of rec.notes) {
      nl.append(h('div', { class: 'item', onclick: () => { setSelection(n.bar, n.bar, { seek: true }); scrollToBar(n.bar); }, title: n.text },
        h('span', { class: 'dot', style: 'background:#f59e0b' }),
        h('div', { class: 'grow' }, h('div', {}, n.text.split('\n')[0]), h('div', { class: 'sub' }, `Bar ${n.bar + 1}`)),
        h('div', { class: 'acts' },
          h('button', { class: 'mini', title: 'Edit', onclick: e => { e.stopPropagation(); addOrEditNote(n.bar); } }, '✎'),
          h('button', { class: 'mini', title: 'Delete', onclick: e => { e.stopPropagation(); deleteNote(n); } }, '✕'))));
    }
  } else nl.innerHTML = '<p class="muted small empty">Select a bar, then press <b>Note</b>.</p>';
}
async function renameSection(s) {
  const v = await askText({ title: 'Rename section', value: s.name, deleteText: 'Delete section' });
  if (v == null) return;
  if (v === '\u0000delete') { deleteSection(s); return; }
  if (v) s.name = v;
  saveSong(); renderPanel(); drawOverlay();
}
function deleteSection(s) {
  S.song.sections = S.song.sections.filter(x => x !== s);
  saveSong(); renderPanel(); drawOverlay();
}
function deleteNote(n) {
  S.song.notes = S.song.notes.filter(x => x !== n);
  saveSong(); renderPanel(); renderSelection(); drawOverlay(); ensureLabelSpace();
}
function renderSwatchesAndLegend() {
  const lg = $('#legend'); lg.innerHTML = '';
  COLORS.forEach((c, i) => {
    const inp = h('input', { type: 'text', value: S.colorLabels[i], title: 'Click to rename this colour' });
    inp.addEventListener('change', () => { S.colorLabels[i] = inp.value.trim() || c.label; Prefs.set('colorLabels', S.colorLabels); renderSwatchesAndLegend(); });
    lg.append(h('span', { class: 'dot', style: `background:${c.c};width:14px;height:14px` }), inp);
  });
}

/* ------------------------------------------------------------------ */
/* Mixer                                                               */
/* ------------------------------------------------------------------ */
function openMixer() {
  const pop = $('#mixerPop');
  if (!pop.hidden) { pop.hidden = true; return; }
  renderMixer();
  const r = $('#btnPart').getBoundingClientRect();
  pop.style.top = (r.bottom + 6) + 'px';
  pop.style.left = clamp(r.left, 8, innerWidth - 348) + 'px';
  pop.hidden = false;
}
function renderMixer() {
  const pop = $('#mixerPop'); pop.innerHTML = '';
  const p = S.song.prefs, api = S.api;
  const partBtn = (t, i) => h('button', { class: 'name pick' + (i === S.trackIdx ? ' cur' : ''), title: i === S.trackIdx ? 'On screen now' : 'Show this part', onclick: () => pickTrack(i) }, trackLabel(t, i));
  if (S.source === 'audio') {
    if (S.score.tracks.length > 1) {
      pop.append(h('h4', {}, 'Parts'), h('p', { class: 'muted small mix-hint' }, 'Click a part to show it.'));
      S.score.tracks.forEach((t, i) => pop.append(h('div', { class: 'mix-row', style: 'grid-template-columns:1fr' }, partBtn(t, i))));
    }
    pop.append(h('h4', {}, 'Recording'));
    const vol = h('input', { type: 'range', min: 0, max: 1.5, step: 0.05, value: p.recVol ?? 1 });
    vol.addEventListener('input', () => { p.recVol = +vol.value; api.masterVolume = p.recVol; saveSong(); });
    pop.append(h('div', { class: 'mix-row', style: 'grid-template-columns:1fr 120px' }, h('span', { class: 'name' }, S.song.audioName), vol));
    pop.append(h('p', { class: 'muted small' }, 'Per-instrument mute/solo works with the Synth sound. Switch to Synth in the Sound menu (bottom right) to use it.'));
    return;
  }
  pop.append(h('h4', {}, 'Parts'), h('p', { class: 'muted small mix-hint' }, 'Click a part to show it. M mutes it, S plays it alone.'));
  if (clickOnly()) pop.append(h('p', { class: 'muted small mix-hint' }, 'Only the metronome is playing now. Pick Synth in the Sound menu (bottom right) to hear the parts.'));
  S.score.tracks.forEach((t, i) => {
    const m = p.mixer[i] ??= { m: false, s: false, v: 1 };
    const mb = h('button', { class: 'ms m' + (m.m ? ' on' : ''), title: 'Mute' }, 'M');
    const sb = h('button', { class: 'ms s' + (m.s ? ' on' : ''), title: 'Solo (hear only this)' }, 'S');
    const vol = h('input', { type: 'range', min: 0, max: 1.5, step: 0.05, value: m.v ?? 1, title: 'Volume' });
    mb.onclick = () => { m.m = !m.m; api.changeTrackMute([t], m.m); mb.classList.toggle('on', m.m); saveSong(); };
    sb.onclick = () => { m.s = !m.s; api.changeTrackSolo([t], m.s); sb.classList.toggle('on', m.s); saveSong(); };
    vol.addEventListener('input', () => { m.v = +vol.value; api.changeTrackVolume([t], m.v); saveSong(); });
    pop.append(h('div', { class: 'mix-row' }, partBtn(t, i), mb, sb, vol));
  });
  const mv = h('input', { type: 'range', min: 0, max: 1.5, step: 0.05, value: p.masterVol ?? 1 });
  mv.addEventListener('input', () => { p.masterVol = +mv.value; if (!clickOnly()) api.masterVolume = p.masterVol; saveSong(); });
  pop.append(h('div', { class: 'mix-row', style: 'grid-template-columns:1fr 90px;margin-top:6px' }, h('span', { class: 'name' }, 'Master volume'), mv));
  pop.append(h('div', { style: 'display:flex;gap:6px;margin-top:10px' },
    h('button', { class: 'btn', onclick: () => { muteOthers(false); } }, 'Mute this track'),
    h('button', { class: 'btn', onclick: () => { muteOthers(true); } }, 'Only this track'),
    h('button', { class: 'btn', onclick: () => { resetMixer(); } }, 'Reset')));
}
function muteOthers(only) {
  const p = S.song.prefs;
  S.score.tracks.forEach((t, i) => {
    const m = p.mixer[i] ??= { m: false, s: false, v: 1 };
    m.s = false; m.m = only ? i !== S.trackIdx : i === S.trackIdx;
  });
  saveSong(); applyPlayerPrefs(); renderMixer();
}
function resetMixer() { S.song.prefs.mixer = {}; S.song.prefs.masterVol = 1; saveSong(); applyPlayerPrefs(); renderMixer(); }

/* ------------------------------------------------------------------ */
/* UI wiring                                                           */
/* ------------------------------------------------------------------ */
function handleFiles(files) {
  const audio = [...files].filter(f => AUDIO_EXT.test(f.name) || f.type.startsWith('audio/'));
  if (audio.length) { S.audioReplace = false; addRecordings(audio); }
  for (const f of files) {
    if (audio.includes(f)) continue;
    if (/\.json$/i.test(f.name)) importBackup(f);
    else if (/\.pdf$/i.test(f.name) || f.type === 'application/pdf') Pdf.importFile(f);
    else importTabFile(f); // Guitar Pro, MusicXML, or anything else alphaTab may read
  }
}
function zoomBy(d) { if (S.kind === 'pdf') Pdf.setZoom(Prefs.get('pdfZoom', 100) + d); else setZoom(Prefs.get('zoom', 115) + d); }
function setZoom(z) {
  if (S.kind === 'pdf') { Pdf.setZoom(z); return; }
  z = clamp(z, 50, 200); Prefs.set('zoom', z);
  $('#zoomLabel').textContent = z + '%';
  S.api.settings.display.scale = z / 100; S.api.updateSettings(); if (S.score) S.api.render();
}
function wireUi() {
  const api = S.api;
  for (const id of ['#btnOpen2', '#btnOpen3']) $(id).onclick = () => $('#fileInput').click();
  $('#btnSample').onclick = openSample;
  $('#fileInput').onchange = e => { handleFiles(e.target.files); e.target.value = ''; };
  $('#audioInput').onchange = e => { const files = [...e.target.files]; e.target.value = ''; addRecordings(files); };
  $('#audioInput').addEventListener('cancel', () => { S.audioReplace = false; });
  $('#importInput').onchange = e => { if (e.target.files[0]) importBackup(e.target.files[0]); e.target.value = ''; };

  $('#btnLibrary').onclick = openDrawer;
  $('#drawerClose').onclick = closeDrawer; $('#drawerBack').onclick = closeDrawer;
  $('#libSearch').oninput = refreshLibraryList;
  $('#btnExport').onclick = () => exportBackup().catch(e => toast('Export failed: ' + e.message, true));
  $('#btnImport').onclick = () => $('#importInput').click();

  $('#btnPanel').onclick = () => { $('#panel').classList.toggle('closed'); $('#btnPanel').classList.toggle('on', !$('#panel').classList.contains('closed')); };
  $('#btnPanel').classList.add('toggle');
  if (innerWidth <= 820) $('#panel').classList.add('closed');
  $('#btnPanel').classList.toggle('on', !$('#panel').classList.contains('closed'));
  $('#zoomIn').onclick = () => zoomBy(10);
  $('#zoomOut').onclick = () => zoomBy(-10);
  $('#btnView').onclick = e => { e.stopPropagation(); syncViewUi(); $('#viewPop').hidden = !$('#viewPop').hidden; };
  $$('#staffSeg button').forEach(b => b.onclick = () => setStaffMode(b.dataset.staff));
  $$('#staffDefSeg button').forEach(b => b.onclick = () => setDefaultStaffMode(b.dataset.staff));
  $$('#jianpuSeg button').forEach(b => b.onclick = () => setJianpuMode(b.dataset.jianpu));
  $$('#cursorSeg button').forEach(b => b.onclick = () => setCursorMode(b.dataset.cursor));
  $('#btnFollow').onclick = toggleFollow;
  $$('#themeSeg button').forEach(b => b.onclick = () => setTheme(b.dataset.t));
  // Auto follows the computer switching between light and dark
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (themeChoice() === 'auto') setTheme('auto'); });
  $('#btnPdfTint').onclick = togglePdfTint;
  $('#btnSfLoad').onclick = () => $('#sfInput').click();
  $('#sfInput').onchange = e => { if (e.target.files[0]) loadSoundFontFile(e.target.files[0]); e.target.value = ''; };
  $('#btnSfReset').onclick = () => useBuiltInSounds();
  $('#btnHelp').onclick = () => showHelp();
  $('#btnSettings').onclick = () => { $('#viewPop').hidden = true; showHelp('settings'); };
  syncViewUi();

  $('#btnPart').onclick = e => { e.stopPropagation(); openMixer(); };
  $('#btnEdit').onclick = () => setEditMode(!S.emode);
  $('#btnLabels').onclick = toggleLabels;
  $('#btnJoinRests').onclick = toggleJoinRests;
  $('#btnInk').onclick = toggleInkShown;
  $('#btnDraw').onclick = () => setDrawMode(!Ink.on);
  $('#btnFull').onclick = () => setFullscreen();
  buildInkBar();
  let hoverRaf = 0;
  $('#at').addEventListener('mousemove', e => { cancelAnimationFrame(hoverRaf); hoverRaf = requestAnimationFrame(() => noteHover(e)); });
  $('#at').addEventListener('mouseleave', () => { cancelAnimationFrame(hoverRaf); Tip.hide(); });
  $('#spaceLess').onclick = () => setLineSpace(Prefs.get('lineSpace', 0) - 1);
  $('#spaceMore').onclick = () => setLineSpace(Prefs.get('lineSpace', 0) + 1);
  $('#btnPrint').onclick = openPrint;

  $('#btnPlay').onclick = () => S.kind === 'pdf' ? Pdf.playPause() : tabPlayPause();
  $('#btnStop').onclick = () => S.kind === 'pdf' ? Pdf.stop() : tabStop();
  const seek = $('#seek');
  seek.addEventListener('input', () => { S.seeking = true; updateTime(seek.value / 1000 * S.endTime, S.endTime); });
  seek.addEventListener('change', () => {
    if (!S.playing) showCursor(); // before the move, so it can tell when the cursor gets there
    api.timePosition = seek.value / 1000 * S.endTime; S.seeking = false;
  });

  // speed
  const chips = $('#speedChips');
  for (const v of [50, 60, 75, 90, 100, 110]) chips.append(h('button', { 'data-v': v, onclick: () => setSpeed(v) }, v + '%'));
  $('#btnSpeed').onclick = e => { e.stopPropagation(); $('#speedPop').hidden = !$('#speedPop').hidden; };
  $('#speedRange').addEventListener('input', e => setSpeed(+e.target.value));
  const bpmIn = $('#speedBpm');
  bpmIn.addEventListener('change', () => { setBpm(+bpmIn.value); bpmIn.blur(); });
  bpmIn.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); bpmIn.blur(); } if (e.key === 'Escape') { S.bpmShown = null; bpmIn.blur(); updateBpm(); } e.stopPropagation(); });
  $('#btnLoop').onclick = loopButton;
  $('#btnCountIn').onclick = () => togglePref('countIn');
  $('#btnMetro').onclick = e => S.kind === 'pdf' ? Pdf.tempoPop(e) : metroPop(e);
  $('#btnSound').onclick = e => { e.stopPropagation(); toggleRecMenu(); };

  // selection panel
  $('#selClear').onclick = clearSelection;
  renderSwatchesAndLegend();
  syncTransportUi();
  Pdf.wire();

  // close popovers on outside click
  document.addEventListener('mousedown', e => {
    if (!e.target.closest('#speedPop,#btnSpeed')) $('#speedPop').hidden = true;
    if (!e.target.closest('#mixerPop,#btnPart')) $('#mixerPop').hidden = true;
    if (!e.target.closest('#viewPop,#btnView')) $('#viewPop').hidden = true;
    if (!e.target.closest('#tempoPop,#btnMetro')) $('#tempoPop').hidden = true;
    if (!e.target.closest('#recMenu,#btnSound')) $('#recMenu').hidden = true;
  });
  $('#modalBack').addEventListener('mousedown', e => { if (e.target.id === 'modalBack') Modal.dismiss(); });

  // drag & drop anywhere
  let dragDepth = 0;
  addEventListener('dragenter', e => { if ([...e.dataTransfer.types].includes('Files')) { dragDepth++; $('#dropOverlay').hidden = false; } });
  addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('#dropOverlay').hidden = true; } });
  addEventListener('dragover', e => e.preventDefault());
  addEventListener('drop', e => { e.preventDefault(); dragDepth = 0; $('#dropOverlay').hidden = true; if (e.dataTransfer.files.length) handleFiles(e.dataTransfer.files); });

  // keyboard
  addEventListener('keydown', e => {
    if (e.ctrlKey && e.key.toLowerCase() === 'o') { e.preventDefault(); $('#fileInput').click(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p' && S.kind === 'tab' && S.score && !Modal.isOpen) { e.preventDefault(); openPrint(); return; }
    if (Modal.isOpen) { if (e.key === 'Escape') Modal.dismiss(); return; }
    if (e.target.matches('input[type=text],input[type=search],textarea,select')) return;
    if (e.key === '?') { showHelp(); return; }
    if (e.key === 'Shift' && S.playing && liveSyncPoints()) recordingOnsets(); // ready for Shift+click
    if (e.key === ' ' && Solo.running && !(e.ctrlKey || e.altKey || e.metaKey)) { e.preventDefault(); Solo.stop(); return; }
    if (e.key === ' ' && e.repeat) { e.preventDefault(); return; } // Space held down: once is enough
    if (inkKey(e)) return;
    if ((e.ctrlKey || e.metaKey) && !e.altKey && /^[zy]$/i.test(e.key) && S.song && S.emode) { e.preventDefault(); editUndo(e.key.toLowerCase() === 'y' || e.shiftKey); return; }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && /^[zy]$/i.test(e.key) && S.song) { e.preventDefault(); undoMarks(e.key.toLowerCase() === 'y' || e.shiftKey); return; }
    if (S.kind === 'tab' && editKey(e)) { e.preventDefault(); return; }
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (S.kind === 'pdf' && S.song) { Pdf.key(e); return; }
    if (e.key === 't' || e.key === 'T') { cycleStaffMode(); return; }
    if (e.key === 'j' || e.key === 'J') { cycleJianpuMode(); return; }
    if (e.key === 'f' || e.key === 'F') { toggleFollow(); return; }
    if (!S.song) return;
    if (e.key === 'g' || e.key === 'G') { setFingerMode(!fingerTabOn()); return; }
    if ((e.key === 'e' || e.key === 'E') && S.kind === 'tab') { setEditMode(!S.emode); return; }
    if (e.key === 'Escape' && S.emode) { setEditMode(false); return; }
    if (e.key === 'b' || e.key === 'B') { cycleCursorMode(); return; }
    switch (e.key) {
      case ' ': e.preventDefault(); tabPlayPause(); break;
      case 'Home': e.preventDefault(); tabStop(); break;
      case 'Escape': clearSelection(); closeDrawer(); $('#recMenu').hidden = true; break;
      case 'l': case 'L': loopButton(); break;
      case 'c': case 'C': togglePref('countIn'); break;
      case 'm': case 'M': togglePref('metronome'); break;
      case '[': setSpeed(S.song.prefs.speed - 5); break;
      case ']': setSpeed(S.song.prefs.speed + 5); break;
      case 'n': case 'N': if (S.sel) { e.preventDefault(); addOrEditNote(S.sel.start); } break;
      case ',': nudgeSync(-20); break;
      case '.': nudgeSync(20); break;
    }
  });
  let wasNarrow = innerWidth <= 820;
  addEventListener('resize', () => {
    $('#mixerPop').hidden = true; $('#recMenu').hidden = true;
    const narrow = innerWidth <= 820;
    if (narrow !== wasNarrow) {
      // on a narrow window the panel floats over the sheet, so start it closed; on a wide one, show it again
      $('#panel').classList.toggle('closed', narrow);
      $('#btnPanel').classList.toggle('on', !narrow);
      wasNarrow = narrow;
    }
  });
}
