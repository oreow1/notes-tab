/* notes-tab: fingering labels.
   Plain script (no build step); shares the page's globals with the other files, see core.js. */
'use strict';

/* ------------------------------------------------------------------ */
/* Fingering labels: one per note, shown in a row under each line      */
/* ------------------------------------------------------------------ */
const NOTE_LINES = 4; // bar notes show up to this many lines; hover shows the rest
const PITCH_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const sameNote = (a, b) => a.track === b.track && a.bar === b.bar && a.voice === b.voice && a.beat === b.beat && a.string === b.string;
const hasFingers = () => !!S.song?.fingers?.some(f => f.track === S.trackIdx);
function beatOf(k) { return S.score?.tracks[k.track]?.staves[0]?.bars[k.bar]?.voices[k.voice]?.beats[k.beat] || null; }
function noteKey(beat, note) { return { track: S.trackIdx, bar: beat.voice.bar.index, voice: beat.voice.index, beat: beat.index, string: note.string }; }
function stringName(note) {
  const tun = note.beat.voice.bar.staff.tuning; // highest string first
  const p = tun[tun.length - note.string];
  return p == null ? '' : PITCH_NAMES[p % 12];
}
/* "1" shows the finger; "1+" also shows the string and fret, e.g. 1 -A4. Short text is drawn large and bold. */
function fingerContent(text, note) {
  const add = /\+$/.test(text), base = add ? text.slice(0, -1).trim() : text;
  const out = [h('span', { class: base.length <= 2 ? 'fn' : 'ft' }, base)];
  if (add && note && !note.isPercussion && note.string > 0) out.push(h('span', { class: 'sf' }, `-${stringName(note)}${note.fret}`));
  return out;
}
function fingerPos(k, sysBottom) {
  const beat = beatOf(k); if (!beat) return null;
  const note = beat.notes.find(n => n.string === k.string) || beat.notes[0];
  const bb = S.api.boundsLookup?.findBeat(beat); if (!bb) return null;
  const sys = bb.barBounds?.masterBarBounds?.staffSystemBounds;
  const nb = bb.notes?.find(x => x.note === note)?.noteHeadBounds;
  const x = nb ? nb.x + nb.w / 2 : bb.visualBounds.x + bb.visualBounds.w / 2;
  const y = (sys && sysBottom.get(sys)) ?? (bb.realBounds.y + bb.realBounds.h);
  return { x, y: y + 3 * S.api.settings.display.scale, note };
}
function fingerClick(e) {
  if (!S.fmode || e.button !== 0) return;
  e.preventDefault(); e.stopPropagation();
  const bl = S.api.boundsLookup; if (!bl) return;
  const r = $('#at').getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  const beat = bl.getBeatAtPos(x, y);
  if (!beat || !beat.notes.length) { if (S.fedit) { commitFinger($('.fing-edit')?.value ?? ''); S.fedit = null; drawOverlay(); } toast('Click a note to label it (rests have no label).'); return; }
  const note = bl.getNoteAtPos(beat, x, y) || beat.notes[0];
  const prev = S.fedit, k = noteKey(beat, note);
  S.lastFing = null;
  openFingerEdit(k);
  if (prev && prev.bar !== k.bar) offerRiffCopy(prev.bar);
}
function openFingerEdit(k) {
  const inp = $('.fing-edit');
  if (S.fedit && inp) commitFinger(inp.value);
  S.fedit = { track: k.track, bar: k.bar, voice: k.voice, beat: k.beat, string: k.string };
  drawOverlay();
}
function commitFinger(text) {
  const k = S.fedit, rec = S.song; if (!k || !rec) return;
  text = (text || '').trim();
  const i = rec.fingers.findIndex(f => sameNote(f, k));
  if (!text) { if (i >= 0) rec.fingers.splice(i, 1); else return; }
  else if (i >= 0) { if (rec.fingers[i].text === text) return; rec.fingers[i].text = text; }
  else rec.fingers.push({ id: uid(), ...k, text });
  saveSong(); ensureLabelSpace();
}
/* Save the open label and move to the next (dir 1) or previous (-1) note; offer to copy a finished bar's labels. */
function fingerStep(dir) {
  const from = S.fedit, inp = $('.fing-edit'); if (!from || !inp) return;
  const next = nextNoteKey(from, dir);
  commitFinger(inp.value);
  S.lastFing = inp.value.trim() ? { ...from } : null;
  if (next) openFingerEdit(next); else { S.fedit = null; drawOverlay(); }
  if (!next || next.bar !== from.bar) offerRiffCopy(from.bar);
}
/* "+" right after a label: show (or hide again) the string and fret on the label just saved. */
function togglePlus(k) {
  const f = S.song.fingers.find(x => sameNote(x, k)); if (!f) return;
  f.text = /\+$/.test(f.text) ? f.text.slice(0, -1).trimEnd() : f.text + '+';
  saveSong(); drawOverlay();
}
/* What is played in a bar (rhythm, strings and frets), to find bars with the same riff. */
function barSignature(track, bar) {
  const b = S.score.tracks[track]?.staves[0]?.bars[bar]; if (!b) return null;
  let notes = 0;
  const sig = b.voices.map(v => v.beats.map(bt => {
    notes += bt.notes.length;
    return [bt.duration, bt.dots, bt.tupletNumerator || 1, bt.tupletDenominator || 1, bt.isRest ? 'r' : '',
      bt.notes.map(n => `${n.string}:${n.fret}${n.isTieDestination ? 't' : ''}${n.isDead ? 'x' : ''}`).sort().join(',')].join('/');
  }).join(' ')).join('|');
  return notes ? sig : null;
}
/* After a bar is labelled: bars with exactly the same notes and no labels yet can get a copy. */
function offerRiffCopy(bar) {
  const rec = S.song, tr = S.trackIdx; if (!rec || S.kind !== 'tab' || !S.score) return;
  const mine = rec.fingers.filter(f => f.track === tr && f.bar === bar); if (!mine.length) return;
  const sig = barSignature(tr, bar); if (!sig) return;
  const labelled = new Set(rec.fingers.filter(f => f.track === tr).map(f => f.bar));
  const targets = [];
  for (let i = 0; i < S.score.masterBars.length; i++) if (i !== bar && !labelled.has(i) && barSignature(tr, i) === sig) targets.push(i);
  if (!targets.length) return;
  const names = targets.slice(0, 6).map(i => i + 1).join(', ') + (targets.length > 6 ? ` and ${targets.length - 6} more` : '');
  offerToast(`Same notes in bar${targets.length > 1 ? 's' : ''} ${names}`, 'Copy labels', () => {
    for (const i of targets) for (const f of mine) rec.fingers.push({ ...f, id: uid(), bar: i });
    saveSong(); drawOverlay(); ensureLabelSpace();
    toast(`Labels copied to ${targets.length} bar${targets.length > 1 ? 's' : ''}`);
  });
}
/* The next (or previous) note that is struck, skipping rests and tied notes. */
function nextNoteKey(k, dir = 1) {
  let b = beatOf(k);
  while (b) {
    b = dir > 0 ? b.nextBeat : b.previousBeat;
    if (!b) return null;
    const ns = b.notes.filter(n => !n.isTieDestination);
    if (ns.length) return noteKey(b, ns.find(n => n.string === k.string) || ns[0]);
  }
  return null;
}
function setFingerMode(on, quiet = false) {
  if (on && (S.kind !== 'tab' || !S.score)) return;
  if (!on && S.fedit) { const inp = $('.fing-edit'); if (inp) commitFinger(inp.value); }
  S.fmode = on; S.fedit = null;
  document.body.classList.toggle('finger-mode', on);
  $('#btnFinger').classList.toggle('on', on);
  if (on) {
    clearSelection();
    if (!Prefs.get('labels', true)) { Prefs.set('labels', true); syncViewUi(); ensureLabelSpace(); }
    if (!quiet) toast('Fingering: click a note and type a finger. Each digit saves and jumps to the next note; + after it adds the string and fret. Esc when done.');
  }
  if (S.song && S.kind === 'tab') drawOverlay();
}
function toggleLabels() { Prefs.set('labels', !Prefs.get('labels', true)); syncViewUi(); if (S.kind === 'tab' && S.song) { ensureLabelSpace(); drawOverlay(); } }
/* Room under each line for the label row and the bar notes (alphaTab scales this padding with the zoom). */
const SPACE_STEP = 12, SPACE_MAX = 8; // View → Space between lines: extra room per step, and the most steps
function labelSpace() {
  let px = 10 + SPACE_STEP * Prefs.get('lineSpace', 0);
  const rec = S.song;
  if (rec && S.kind === 'tab' && showLabelsNow()) {
    if (hasFingers()) px += 24;
    if (rec.notes.length) {
      // the tallest bar note as last drawn; before the first drawing, a rough guess from the text length
      const guess = () => 17 * Math.min(NOTE_LINES, Math.max(...rec.notes.map(n => n.text.split('\n').reduce((s, l) => s + Math.max(1, Math.ceil(l.length / 40)), 0))));
      px += 10 + (S.notePx || guess());
    }
  }
  return px;
}
function ensureLabelSpace(render = true) {
  const want = labelSpace(), d = S.api.settings.display;
  if (d.systemPaddingBottom === want) return;
  d.systemPaddingBottom = want; S.api.updateSettings();
  if (render && S.score) S.api.render();
}
function setLineSpace(n) {
  n = clamp(n, 0, SPACE_MAX); Prefs.set('lineSpace', n); syncViewUi();
  if (S.kind === 'tab') ensureLabelSpace();
}
/* Labels and bar notes are drawn when switched on, except in a print made without them. */
const showLabelsNow = () => S.printOpts ? S.printOpts.labels : Prefs.get('labels', true);
