/* notes-tab: fingering labels.
   Plain script (no build step); shares the page's globals with the other files, see core.js. */
'use strict';

/* ------------------------------------------------------------------ */
/* Fingering labels: one per note, shown in a row under each line      */
/* ------------------------------------------------------------------ */
const NOTE_LINES = 4; // bar notes show up to this many lines; hover shows the rest
const PITCH_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
/* A label's key: track, staff (0 = top; piano's bass staff is 1), bar, voice, beat, and which note of the beat:
   its string on a fretted instrument, or its pitch (MIDI number) on piano, erhu and other parts without strings.
   Older labels have no staff (= 0) and, without strings, no pitch (= the beat's first note). */
const strOf = s => s > 0 ? s : null; // alphaTab gives notes without strings NaN, which is saved as null
const sameNote = (a, b) => a.track === b.track && (a.staff ?? 0) === (b.staff ?? 0) && a.bar === b.bar && a.voice === b.voice &&
  a.beat === b.beat && strOf(a.string) === strOf(b.string) && (a.pitch == null || b.pitch == null || a.pitch === b.pitch);
const hasFingers = () => !!S.song?.fingers?.some(f => f.track === S.trackIdx);
function beatOf(k) { return S.score?.tracks[k.track]?.staves[k.staff ?? 0]?.bars[k.bar]?.voices[k.voice]?.beats[k.beat] || null; }
function noteKey(beat, note) {
  const k = { track: S.trackIdx, staff: beat.voice.bar.staff.index, bar: beat.voice.bar.index, voice: beat.voice.index, beat: beat.index, string: strOf(note.string) };
  if (k.string == null) k.pitch = note.realValue;
  return k;
}
/* The note a key points at in its beat. */
function noteOf(beat, k) {
  const ns = beat.notes;
  return (strOf(k.string) != null ? ns.find(n => n.string === k.string) : k.pitch != null ? ns.find(n => n.realValue === k.pitch) : null) || ns[0];
}
// height of one label row (at 100% zoom, scaled by Settings → Labels size); a chord's labels stack, the top note's on top
const labelRow = () => 16 * look().labelSize / 100;
const noteName = n => PITCH_NAMES[n.realValue % 12] + (Math.floor(n.realValue / 12) - 1); // MIDI 60 = C4
function stringName(note) {
  const tun = note.beat.voice.bar.staff.tuning; // highest string first
  const p = tun[tun.length - note.string];
  return p == null ? '' : PITCH_NAMES[p % 12];
}
/* "1" shows the finger; "1+" also shows the string and fret, e.g. 1 -A4. Short text is drawn large and bold. */
function fingerContent(text, note) {
  const add = /\+$/.test(text), base = add ? text.slice(0, -1).trim() : text;
  const out = [h('span', { class: base.length <= 2 ? 'fn' : 'ft' }, base)];
  if (add && note && !note.isPercussion) {
    if (note.string > 0) out.push(h('span', { class: 'sf' }, `-${stringName(note)}${note.fret}`));
    else if (note.realValue >= 0) out.push(h('span', { class: 'sf' }, noteName(note))); // piano, erhu ...: "1 C5"
  }
  return out;
}
/* Where labels go on each line: under the staff their note is on. The bottom staff's labels sit under the lowest
   thing drawn on the line (lyrics, jianpu ...); an upper staff's (piano's right hand) sit right under its top staff
   line (above its own jianpu line, if shown), where alphaTab adds the room for them, see upperLabelSpace. */
function labelBottoms(bl) {
  const out = new Map(), nStaves = S.score?.tracks[S.trackIdx]?.staves.length || 1;
  for (const sys of bl.staffSystems) {
    let all = 0; const staff = new Map();
    for (const mb of sys.bars) {
      all = Math.max(all, mb.visualBounds.y + mb.visualBounds.h);
      for (const bb of mb.bars || []) {
        const st = bb.bar?.staff; if (!st || st.track.index !== S.trackIdx) continue;
        const prev = staff.get(st.index); // a staff with jianpu has two staff lines; keep the top one
        if (!prev || bb.visualBounds.y < prev.top || (bb.visualBounds.y === prev.top && bb.visualBounds.y + bb.visualBounds.h > prev.bottom))
          staff.set(st.index, { top: bb.visualBounds.y, bottom: bb.visualBounds.y + bb.visualBounds.h });
      }
    }
    out.set(sys, s => s >= nStaves - 1 ? all : staff.get(s)?.bottom ?? all);
  }
  return out;
}
/* Each label's row in its beat's stack: labels of one beat on one staff stack with the highest note on top. */
function labelRowsOf(keys) {
  const groups = new Map(), row = new Map();
  for (const k of keys) {
    const beat = beatOf(k); if (!beat) continue;
    const g = `${k.staff ?? 0}/${k.bar}/${k.voice}/${k.beat}`;
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push({ k, v: noteOf(beat, k).realValue });
  }
  for (const list of groups.values()) list.sort((a, b) => b.v - a.v).forEach((e, i) => row.set(e.k, i));
  return row;
}
/* The most labels stacked on one beat of a staff of the shown track (0 when it has none). */
function labelStack(staff) {
  const keys = (S.song?.fingers || []).filter(f => f.track === S.trackIdx && (f.staff ?? 0) === staff);
  if (!keys.length || !S.score) return 0;
  const rows = labelRowsOf(keys);
  return 1 + Math.max(0, ...rows.values());
}
function fingerPos(k, bottoms, row = 0) {
  const beat = beatOf(k); if (!beat) return null;
  const note = noteOf(beat, k);
  const bb = S.api.boundsLookup?.findBeat(beat); if (!bb) return null;
  const sys = bb.barBounds?.masterBarBounds?.staffSystemBounds;
  const nb = bb.notes?.find(x => x.note === note)?.noteHeadBounds;
  const x = nb ? nb.x + nb.w / 2 : bb.visualBounds.x + bb.visualBounds.w / 2;
  const y = (sys && bottoms.get(sys)?.(k.staff ?? 0)) ?? (bb.realBounds.y + bb.realBounds.h);
  const sc = S.api.settings.display.scale;
  return { x, y: y + (3 + row * labelRow()) * sc, note };
}
/* The beat under the mouse. alphaTab's getBeatAtPos can give the wrong staff of a part with several staves (a click
   on piano's right hand returns the left hand), so this picks the shown track's staff nearest the click itself. */
function beatAtPos(bl, x, y) {
  let best = null, bestD = Infinity;
  for (const sys of bl.staffSystems) for (const mb of sys.bars) {
    const r = mb.realBounds; if (x < r.x || x > r.x + r.w) continue;
    for (const bb of mb.bars || []) {
      if (bb.bar?.staff?.track.index !== S.trackIdx) continue;
      const v = bb.visualBounds, d = y < v.y ? v.y - y : y > v.y + v.h ? y - v.y - v.h : 0;
      if (d < bestD) { bestD = d; best = bb; }
    }
  }
  if (!best || bestD > 40 * S.api.settings.display.scale) return bl.getBeatAtPos(x, y);
  const hit = best.findBeatAtPos(x);
  return hit?.beat ?? hit ?? bl.getBeatAtPos(x, y);
}
function fingerClick(e) {
  if (!S.fmode || e.button !== 0) return;
  e.preventDefault(); e.stopPropagation();
  const bl = S.api.boundsLookup; if (!bl) return;
  const r = $('#at').getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  const beat = beatAtPos(bl, x, y);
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
  S.fedit = { track: k.track, staff: k.staff ?? 0, bar: k.bar, voice: k.voice, beat: k.beat, string: strOf(k.string) };
  if (k.pitch != null) S.fedit.pitch = k.pitch;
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
/* What is played in a bar on every staff of the track (rhythm, and strings and frets, or pitches), to find bars with the same riff. */
function barSignature(track, bar) {
  const tr = S.score.tracks[track]; if (!tr) return null;
  let notes = 0;
  const sig = tr.staves.map(st => (st.bars[bar]?.voices || []).map(v => v.beats.map(bt => {
    notes += bt.notes.length;
    return [bt.duration, bt.dots, bt.tupletNumerator || 1, bt.tupletDenominator || 1, bt.isRest ? 'r' : '',
      bt.notes.map(n => (n.string > 0 ? `${n.string}:${n.fret}` : `p${n.realValue}`) + (n.isTieDestination ? 't' : '') + (n.isDead ? 'x' : '')).sort().join(',')].join('/');
  }).join(' ')).join('|')).join('||');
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
/* The next (or previous) note that is struck, skipping rests and tied notes. On a fretted instrument it moves
   to the next beat (same string if it can); without strings (piano ...) it first goes up through a chord, low to high. */
function nextNoteKey(k, dir = 1) {
  let b = beatOf(k); if (!b) return null;
  const struck = bt => bt.notes.filter(n => !n.isTieDestination).sort((x, y) => x.realValue - y.realValue);
  if (strOf(k.string) == null) {
    const ns = struck(b), i = ns.indexOf(noteOf(b, k));
    if (i >= 0 && ns[i + dir]) return noteKey(b, ns[i + dir]);
  }
  while (b) {
    b = dir > 0 ? b.nextBeat : b.previousBeat;
    if (!b) return null;
    const ns = struck(b);
    if (!ns.length) continue;
    if (strOf(k.string) != null) return noteKey(b, ns.find(n => n.string === k.string) || ns[0]);
    return noteKey(b, dir > 0 ? ns[0] : ns[ns.length - 1]);
  }
  return null;
}
function setFingerMode(on, quiet = false) {
  if (on && (S.kind !== 'tab' || !S.score)) return;
  if (on && Ink.on) setDrawMode(false);
  if (!on && S.fedit) { const inp = $('.fing-edit'); if (inp) commitFinger(inp.value); }
  S.fmode = on; S.fedit = null;
  document.body.classList.toggle('finger-mode', on);
  $('#btnFinger').classList.toggle('on', on);
  syncInkUi(); // the side bar's fingering button (fullscreen)
  if (on) {
    clearSelection();
    if (!Prefs.get('labels', true)) { Prefs.set('labels', true); syncViewUi(); ensureLabelSpace(); }
    if (!quiet) toast('Fingering: click a note and type a finger. Each digit saves and jumps to the next note; + after it adds the string and fret (or the note name). Esc when done.');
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
    if (hasFingers()) px += 8 + labelRow() * Math.max(1, labelStack(lastStaff()));
    if (rec.notes.length) {
      // the tallest bar note as last drawn; before the first drawing, a rough guess from the text length
      const guess = () => 17 * look().noteSize / 100 * Math.min(NOTE_LINES, Math.max(...rec.notes.map(n => n.text.split('\n').reduce((s, l) => s + Math.max(1, Math.ceil(l.length / 40)), 0))));
      px += 10 + (S.notePx || guess());
    }
  }
  return px;
}
const lastStaff = () => (S.score?.tracks[S.trackIdx]?.staves.length || 1) - 1;
/* Room under the upper staves (piano's right hand) for their labels. With one track shown, alphaTab adds
   lastNotationStaffPaddingBottom under the top staff line of each line only (the others get notationStaffPaddingBottom),
   so this works for piano's two staves; it is only set when an upper staff of a part with several staves has labels. */
function upperLabelSpace() {
  if (!S.song || S.kind !== 'tab' || !showLabelsNow() || lastStaff() < 1) return 0;
  let rows = 0;
  for (let s = 0; s < lastStaff(); s++) rows = Math.max(rows, labelStack(s));
  return rows ? 8 + labelRow() * rows : 0;
}
function ensureLabelSpace(render = true) {
  const up = upperLabelSpace(), want = labelSpace(), d = S.api.settings.display;
  if (d.systemPaddingBottom === want && d.lastNotationStaffPaddingBottom === up) return;
  d.systemPaddingBottom = want; d.lastNotationStaffPaddingBottom = up; S.api.updateSettings();
  if (render && S.score) S.api.render();
}
function setLineSpace(n) {
  n = clamp(n, 0, SPACE_MAX); Prefs.set('lineSpace', n); syncViewUi();
  if (S.kind === 'tab') ensureLabelSpace();
}
/* Labels and bar notes are drawn when switched on, except in a print made without them. */
const showLabelsNow = () => S.printOpts ? S.printOpts.labels : Prefs.get('labels', true);
