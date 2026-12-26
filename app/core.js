/* notes-tab — offline Guitar Pro player with practice tools.
   Rendering and playback by alphaTab (MPL-2.0, https://alphatab.net).
   The app is split into plain scripts that share one global scope, loaded in this order (see notes-tab.html):
     core.js        helpers, toasts and dialogs, storage, app state
     practice.js    count-in, metronome over a recording, play / pause
     metronome.js   the standalone metronome: in the Metronome menu and as a floating window
     app.js         start-up, opening songs, view, sound source, transport, selection, overlay, panel, mixer, UI wiring
     fingering.js   fingering labels and the room under each line
     noteedit.js    Edit mode: changing the notes of the score itself
     align.js       lining a recording up with the tab by pitch (for auto-sync)
     recordings.js  several recordings per song, recording analysis, the Sync window
     library.js     library drawer, backup export / import, labels files
     print.js       print / save as PDF
     pdf.js         PDF score mode
     settings.js    Settings: theme, colours, highlight opacity, fonts, sizes
     guide.js       the ? window: guide and keyboard shortcuts
     draw.js        drawing on the sheet, fullscreen
     boot.js        loads alphaTab and starts the app (last, so every file is ready)
   Only boot.js runs anything at load time apart from defining things, so the order only matters for
   definitions used at load time: makeClicker (practice.js) is used by metronome.js and pdf.js. */
'use strict';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') el.style.cssText = v;
    else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null) el.append(c.nodeType ? c : document.createTextNode(c));
  return el;
};
const b64ToBytes = s => { const bin = atob(s); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; };
const bytesToB64 = u8 => { let s = ''; const CH = 0x8000; for (let i = 0; i < u8.length; i += CH) s += String.fromCharCode.apply(null, u8.subarray(i, i + CH)); return btoa(s); };
const fmtTime = ms => { ms = Math.max(0, ms || 0); const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const fmtTimeFine = sec => `${Math.floor(sec / 60)}:${(sec % 60).toFixed(2).padStart(5, '0')}`;
const uid = () => Math.random().toString(36).slice(2, 10);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

const COLORS = [
  { c: '#ef4444', label: 'Hard' },
  { c: '#f59e0b', label: 'Working on it' },
  { c: '#22c55e', label: 'Got it' },
  { c: '#3b82f6', label: 'Blue' },
  { c: '#a855f7', label: 'Purple' },
];
const SECTION_COLORS = ['#6366f1', '#0ea5e9', '#14b8a6', '#f97316', '#ec4899', '#84cc16', '#8b5cf6', '#eab308'];

/* ------------------------------------------------------------------ */
/* Toasts, modal, tooltip                                              */
/* ------------------------------------------------------------------ */
function toast(msg, err = false) {
  const t = h('div', { class: 'toast' + (err ? ' err' : '') }, msg);
  $('#toasts').append(t);
  setTimeout(() => t.remove(), err ? 6000 : 2800);
}
/* A toast with one action button; ignoring it (or ✕) skips. Clicking it keeps the keyboard focus where it was. */
function offerToast(msg, label, fn, ms = 12000) {
  $('.toast.offer')?.remove();
  const keep = e => e.preventDefault();
  const t = h('div', { class: 'toast offer' }, h('span', {}, msg),
    h('button', { class: 'btn primary', onmousedown: keep, onclick: () => { t.remove(); fn(); } }, label),
    h('button', { class: 'mini', title: 'Skip', onmousedown: keep, onclick: () => t.remove() }, '✕'));
  $('#toasts').append(t);
  setTimeout(() => t.remove(), ms);
}
const Modal = {
  open(content, size = false) { // size: true = wide, or a class name such as 'help'
    for (const id of ['#viewPop', '#speedPop', '#mixerPop', '#tempoPop', '#recMenu']) { const el = $(id); if (el) el.hidden = true; }
    const m = $('#modal'); m.innerHTML = ''; m.className = 'modal' + (size ? ' ' + (size === true ? 'wide' : size) : '');
    m.append(...[content].flat());
    $('#modalBack').hidden = false; Modal.guard = null;
    const f = m.querySelector('textarea,input[type=text]'); if (f) setTimeout(() => { f.focus(); f.select?.(); }, 30);
  },
  close() { $('#modalBack').hidden = true; $('#modal').innerHTML = ''; Modal.guard = null; Modal.onClose?.(); Modal.onClose = null; },
  // a click beside the window or Esc: a window with unsaved work (guard() gives a reason) stays open
  dismiss() { const why = Modal.guard?.(); if (why) toast(why); else Modal.close(); },
  get isOpen() { return !$('#modalBack').hidden; },
};
function askText({ title, label, value = '', multiline = false, okText = 'Save', deleteText = null }) {
  return new Promise(res => {
    const input = multiline ? h('textarea', {}, value) : h('input', { type: 'text', value });
    const done = v => { Modal.onClose = null; Modal.close(); res(v); };
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter' && (!multiline || e.ctrlKey)) { e.preventDefault(); done(input.value.trim()); }
      if (e.key === 'Escape') done(null);
    });
    Modal.onClose = () => res(null);
    Modal.open([
      h('h3', {}, title), label ? h('p', { class: 'muted small' }, label) : null, input,
      h('div', { class: 'actions' },
        deleteText ? h('button', { class: 'btn danger left', onclick: () => done('\u0000delete') }, deleteText) : null,
        h('button', { class: 'btn', onclick: () => done(null) }, 'Cancel'),
        h('button', { class: 'btn primary', onclick: () => done(input.value.trim()) }, okText)),
    ]);
  });
}
function confirmBox(title, text, okText = 'Delete') {
  return new Promise(res => {
    const done = v => { Modal.onClose = null; Modal.close(); res(v); };
    Modal.onClose = () => res(false);
    Modal.open([h('h3', {}, title), h('p', {}, text), h('div', { class: 'actions' },
      h('button', { class: 'btn', onclick: () => done(false) }, 'Cancel'),
      h('button', { class: 'btn primary', onclick: () => done(true) }, okText))]);
  });
}
const Tip = {
  el: null,
  show(text, x, y) { if (!this.el) { this.el = h('div', { class: 'tip' }); document.body.append(this.el); } this.el.textContent = text; this.el.style.display = 'block'; this.move(x, y); },
  move(x, y) { if (!this.el) return; const r = this.el.getBoundingClientRect(); this.el.style.left = clamp(x + 12, 4, innerWidth - r.width - 4) + 'px'; this.el.style.top = clamp(y + 14, 4, innerHeight - r.height - 4) + 'px'; },
  hide() { if (this.el) this.el.style.display = 'none'; },
};

/* ------------------------------------------------------------------ */
/* Storage (IndexedDB): songs + recordings                             */
/* ------------------------------------------------------------------ */
const DB = {
  db: null,
  open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('tab-player', 2);
      r.onupgradeneeded = () => {
        const d = r.result, have = n => d.objectStoreNames.contains(n);
        if (!have('songs')) d.createObjectStore('songs', { keyPath: 'id' });
        if (!have('audio')) d.createObjectStore('audio');
        if (!have('kv')) d.createObjectStore('kv');
      };
      r.onsuccess = () => { this.db = r.result; res(); };
      r.onerror = () => rej(r.error);
    });
  },
  req(store, mode, fn) {
    return new Promise((res, rej) => {
      const t = this.db.transaction(store, mode); const q = fn(t.objectStore(store));
      t.oncomplete = () => res(q ? q.result : undefined); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
    });
  },
  allSongs() { return this.req('songs', 'readonly', s => s.getAll()); },
  getSong(id) { return this.req('songs', 'readonly', s => s.get(id)); },
  putSong(rec) { return this.req('songs', 'readwrite', s => s.put(rec)); },
  delSong(id) { return this.req('songs', 'readwrite', s => s.delete(id)); },
  getAudio(id) { return this.req('audio', 'readonly', s => s.get(id)); },
  putAudio(id, a) { return this.req('audio', 'readwrite', s => s.put(a, id)); },
  delAudio(id) { return this.req('audio', 'readwrite', s => s.delete(id)); },
  getKv(k) { return this.req('kv', 'readonly', s => s.get(k)); },
  putKv(k, v) { return this.req('kv', 'readwrite', s => s.put(v, k)); },
  delKv(k) { return this.req('kv', 'readwrite', s => s.delete(k)); },
};
const Prefs = {
  get(k, d) { try { const v = localStorage.getItem('tp-' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('tp-' + k, JSON.stringify(v)); } catch { } },
};

async function hashBytes(u8) {
  try {
    const d = await crypto.subtle.digest('SHA-256', u8);
    return [...new Uint8Array(d)].slice(0, 12).map(b => b.toString(16).padStart(2, '0')).join('');
  } catch {
    let h1 = 0x811c9dc5; for (let i = 0; i < u8.length; i++) { h1 ^= u8[i]; h1 = Math.imul(h1, 0x01000193); }
    return 'f' + (h1 >>> 0).toString(16) + u8.length.toString(16);
  }
}
/* A tab song's player settings, before the user changes any. */
const defaultPrefs = () => ({ track: null, speed: 100, countIn: false, metronome: false, loop: false, loopRange: null, mixer: {}, source: 'synth', cursor: 'note' });
const emptySync = () => ({ points: [], fit: true });
function newSongRecord(id, fileName, bytes, score) {
  return {
    id, fileName, file: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    title: (score.title || '').trim() || fileName.replace(/\.[^.]+$/, ''),
    artist: (score.artist || '').trim(),
    added: Date.now(), opened: Date.now(),
    notes: [], highlights: {}, sections: [], fingers: [],
    prefs: defaultPrefs(),
    recordings: [], recId: null, audioName: null, sync: emptySync(), modified: Date.now(),
  };
}

/* ------------------------------------------------------------------ */
/* App state                                                           */
/* ------------------------------------------------------------------ */
const S = {
  kind: 'tab', // 'tab' (Guitar Pro / MusicXML) or 'pdf' (see pdf.js)
  api: null, sf: null, song: null, score: null, trackIdx: 0,
  sel: null, selDown: null, playing: false, ready: false, source: 'synth',
  endTime: 0, seeking: false, saveTimer: 0, savePending: null, songs: [],
  colorLabels: Prefs.get('colorLabels', COLORS.map(c => c.label)),
  sfBuiltIn: null, sfName: null, // the built-in soundfont, and the name of a loaded one (null = built-in)
  petaluma: false,       // the Petaluma music font is in use (its time signatures get shrunk)
  renderSeq: 0,          // counts finished renders, so code can wait for the next one
  notePx: 0,             // height of the tallest bar note as last drawn (room under each line)
  fedit: null, lastFing: null, // the label box open (a label clicked outside Edit), the label just typed (for "+")
  emode: false, nsel: null, nselTo: null, etab: 'notes', // Edit: on, the picked note, the end of a picked run, the edit bar's tab
  counting: false, countTimer: 0, // a count-in is clicking
  tlCache: null, beatMap: null,   // bars in playing order; the beats in recording time
  audioReplace: false,   // the next recording picked replaces the one in use instead of being added
  printOpts: null, printSaved: null, // while a print is being prepared: its options, and the screen settings to restore
};
function saveSong() {
  if (!S.song) return;
  clearTimeout(S.saveTimer);
  const rec = S.song;
  rec.modified = Date.now();
  trackHistory(rec);
  // the recording in use lives in rec.audioName / rec.sync; keep its entry in the list up to date
  const cur = activeRecording(rec);
  if (cur) { cur.name = rec.audioName || cur.name; cur.sync = rec.sync; }
  S.savePending = rec;
  S.saveTimer = setTimeout(flushSave, 250);
}
/* Write a waiting save now (saveSong waits a moment so a burst of changes is one write). Also run when the page
   is closed, reloaded or hidden, so the last change isn't lost. */
function flushSave() {
  clearTimeout(S.saveTimer);
  const rec = S.savePending; S.savePending = null;
  if (rec) DB.putSong(rec).catch(e => toast('Could not save: ' + e.message, true));
}
addEventListener('pagehide', flushSave);

/* Undo and redo (Ctrl+Z / Ctrl+Y) for what you add to a song: fingering labels, bar notes, sections, highlights
   (and a PDF's boxes and notes). Every save compares them with how they were at the last save; a change keeps the
   old state as one undo step. Drawings have their own undo, see draw.js. Kept until you open another song. */
const MARK_KEYS = ['fingers', 'notes', 'sections', 'highlights', 'boxes'];
const MARK_NAMES = { fingers: 'label', notes: 'note', sections: 'section', highlights: 'highlight', boxes: 'highlight' };
const History = { undo: [], redo: [], last: null, songId: null };
const marksOf = rec => JSON.stringify(MARK_KEYS.map(k => rec[k] ?? null));
function trackHistory(rec) {
  const now = marksOf(rec);
  if (History.songId !== rec.id) { Object.assign(History, { songId: rec.id, undo: [], redo: [], last: now }); return; }
  if (now === History.last) return;
  History.undo.push(History.last); if (History.undo.length > 200) History.undo.shift();
  History.redo = []; History.last = now;
}
/* Go back one step (or forward again, redo). Returns what changed, e.g. 'label', or null if there was nothing. */
function stepHistory(redo = false) {
  const rec = S.song; if (!rec || History.songId !== rec.id) return null;
  trackHistory(rec); // a change not saved yet becomes a step first
  const from = redo ? History.redo : History.undo, to = redo ? History.undo : History.redo;
  if (!from.length) return null;
  const was = JSON.parse(History.last), snap = from.pop();
  to.push(History.last); History.last = snap;
  let what = null;
  JSON.parse(snap).forEach((v, i) => {
    const k = MARK_KEYS[i]; if (v === null && rec[k] == null) return;
    if (JSON.stringify(v) !== JSON.stringify(was[i])) what ??= MARK_NAMES[k];
    rec[k] = v;
  });
  saveSong();
  return { what: what || 'change', before: was, after: JSON.parse(snap) };
}
document.addEventListener('visibilitychange', () => { if (document.hidden) flushSave(); });
