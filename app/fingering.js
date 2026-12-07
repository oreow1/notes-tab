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
/* "1" shows the finger; "1+" also shows the string and fret, e.g. 1 -A4. Short text is drawn large and bold.
   Above the staff (erhu ...), 内 / 外 sit small above the finger they belong to: 内三 shows 三 with 内 over it. */
const isZh = t => /[\u3400-\u9fff]/.test(t);
function fingerContent(text, note) {
  const add = /\+$/.test(text), base = add ? text.slice(0, -1).trim() : text, above = labelsAboveStaff();
  const str = above && /^([内外])(.+)$/.exec(base);
  const out = [str
    ? h('span', { class: 'fn zh str' }, h('span', { class: 'pos' }, str[1]), str[2])
    : h('span', { class: (base.length <= 2 ? 'fn' : 'ft') + (isZh(base) || (/^\d$/.test(base) && above) ? ' zh' : '') }, base)];
  if (add && note && !note.isPercussion) {
    if (note.string > 0) out.push(h('span', { class: 'sf' }, `-${stringName(note)}${note.fret}`));
    else if (note.realValue >= 0) out.push(h('span', { class: 'sf' }, noteName(note))); // piano, erhu ...: "1 C5"
  }
  return out;
}
/* Where labels go on each line: under the staff their note is on. The bottom staff's labels sit under the lowest
   thing drawn on the line (lyrics, jianpu ...); an upper staff's (piano's right hand) sit right under its top staff
   line (above its own jianpu line, if shown), where alphaTab adds the room for them, see upperLabelSpace. */
/* Erhu, violin, voice, flute (one staff, no strings in the file): labels go above the staff, over the bowing marks,
   as fingerings are written for these. Guitar, bass and piano keep them under the line. */
const labelsAboveStaff = () => lastStaff() === 0 && fingerKind() === 'notes';
function labelBottoms(bl) {
  const out = new Map(), nStaves = S.score?.tracks[S.trackIdx]?.staves.length || 1;
  const above = labelsAboveStaff(), stack = above ? Math.max(1, labelStack(0)) : 0;
  for (const sys of bl.staffSystems) {
    let all = 0, top = null; const staff = new Map();
    for (const mb of sys.bars) {
      all = Math.max(all, mb.visualBounds.y + mb.visualBounds.h);
      if (above && (top == null || mb.visualBounds.y < top)) top = mb.visualBounds.y; // the top of the line, over the bowing marks and words
      for (const bb of mb.bars || []) {
        const st = bb.bar?.staff; if (!st || st.track.index !== S.trackIdx) continue;
        const prev = staff.get(st.index); // a staff with jianpu has two staff lines; keep the top one
        if (!prev || bb.visualBounds.y < prev.top || (bb.visualBounds.y === prev.top && bb.visualBounds.y + bb.visualBounds.h > prev.bottom))
          staff.set(st.index, { top: bb.visualBounds.y, bottom: bb.visualBounds.y + bb.visualBounds.h });
      }
    }
    const fn = s => s >= nStaves - 1 ? all : staff.get(s)?.bottom ?? all;
    if (above && top != null) { fn.labelTop = top; fn.stack = stack; }
    out.set(sys, fn);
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
    const note = noteOf(beat, k); if (!note) continue; // its note was deleted (the beat is a rest now)
    groups.get(g).push({ k, v: note.realValue });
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
  const note = noteOf(beat, k); if (!note) return null;
  const bb = S.api.boundsLookup?.findBeat(beat); if (!bb) return null;
  const sys = bb.barBounds?.masterBarBounds?.staffSystemBounds;
  const nb = bb.notes?.find(x => x.note === note)?.noteHeadBounds;
  const x = nb ? nb.x + nb.w / 2 : bb.visualBounds.x + bb.visualBounds.w / 2;
  const fn = sys && bottoms.get(sys), sc = S.api.settings.display.scale;
  // above the staff: the stack ends just above the line, the top note's label first
  if (fn?.labelTop != null) return { x, y: fn.labelTop - ((fn.stack - row) * labelRow() + 3) * sc, note, box: nb || bb.visualBounds, above: true };
  const y = fn?.(k.staff ?? 0) ?? (bb.realBounds.y + bb.realBounds.h);
  return { x, y: y + (3 + row * labelRow()) * sc, note, box: nb || bb.visualBounds };
}
/* What kind of part is shown, for the fingering hints and keys: 'fret' (guitar, bass, ukulele ...),
   'keys' (piano), 'drums', or 'notes' (erhu, voice, flute and other parts without strings). */
function fingerKind() {
  const t = S.score?.tracks[S.trackIdx], st = t?.staves[0];
  if (!st) return 'fret';
  if (st.isPercussion) return 'drums';
  if (st.tuning?.length) return 'fret';
  const prog = t.playbackInfo?.program ?? -1;
  return t.staves.length > 1 || (prog >= 0 && prog <= 7) || /piano|keys|keyboard/i.test(t.name || '') ? 'keys' : 'notes';
}
/* Erhu-style labels: a part without strings named erhu (二胡, gaohu ...) or already labelled in Chinese.
   There 1-4 type 一 二 三 四, N / W put 内 / 外 (inner / outer string) on the next finger, and L / T mark the
   bowing: 拉 (pull, down-bow ⊓) or 推 (push, up-bow V), into the score itself. */
const ZH_FINGERS = ['0', '一', '二', '三', '四'];
function erhuStyle() {
  if (fingerKind() !== 'notes') return false;
  const t = S.score?.tracks[S.trackIdx];
  return /erhu|huqin|gaohu|zhonghu|banhu|二胡|胡/i.test(t?.name || '') || !!S.song?.fingers?.some(f => f.track === S.trackIdx && /[\u3400-\u9fff]/.test(f.text));
}
/* 拉 / 推 on the note of the open label box (pressing the same one again takes it off). The label box stays. */
function bowMark(k, stroke) {
  const PS = alphaTab.model.PickStroke, beat = beatOf(k); if (!beat) return;
  const off = beat.pickStroke === stroke;
  if (editScore(b => { b.pickStroke = off ? PS.None : stroke; }, null, k))
    toast(off ? 'Bowing mark removed' : stroke === PS.Down ? '拉 ⊓ down-bow' : '推 V up-bow');
}

/* The strip at the top of the sheet in fingering mode: how it works for this kind of part, and Done. */
function renderFingerBar() {
  const bar = $('#fingerBar'); if (!bar) return;
  bar.hidden = !S.fmode; if (!S.fmode) return;
  const kind = fingerKind(), kb = t => h('kbd', {}, t), zh = erhuStyle();
  const what = zh ? [kb('1'), '–', kb('4'), ' 一二三四, ', kb('0'), ' open string, ', kb('N'), ' / ', kb('W'), ' 内 / 外 first, ', kb('L'), ' / ', kb('T'), ' 拉 ⊓ / 推 V'] : {
    fret: [kb('1'), '–', kb('4'), ' finger, ', kb('0'), ' open string'],
    keys: [kb('1'), '–', kb('5'), ' finger (thumb is 1)'],
    notes: [kb('1'), '–', kb('4'), ' finger, ', kb('0'), ' open string'],
    drums: [kb('R'), ' or ', kb('L'), ' hand, or a number'],
  }[kind];
  const move = { fret: ' next note on the string', keys: ' next note (up through a chord first)', notes: ' next note', drums: ' next note' }[kind];
  const plus = { fret: ' adds the string and fret', keys: ' adds the note name', notes: ' adds the note name' }[kind];
  bar.replaceChildren(
    h('b', {}, 'Fingering'),
    h('span', {}, 'Click a note, type ', ...what),
    h('span', {}, kb('←'), ' ', kb('→'), move),
    plus ? h('span', {}, kb('+'), plus) : '',
    h('span', {}, kb('Del'), ' clears, ', kb('Ctrl+Z'), ' undoes'),
    h('button', { class: 'btn primary', onclick: () => setFingerMode(false), title: 'Stop labelling (G or Esc)' }, 'Done'));
}
/* The box around a note on the sheet (its fret number or note head; the whole beat if alphaTab gives none). */
function noteBounds(beat, note) {
  const bb = S.api.boundsLookup?.findBeat(beat);
  return bb?.notes?.find(x => x.note === note)?.noteHeadBounds || bb?.visualBounds || null;
}
const placeRing = (el, b, pad = 3) => Object.assign(el.style, { left: `${b.x - pad}px`, top: `${b.y - pad}px`, width: `${b.w + 2 * pad}px`, height: `${b.h + 2 * pad}px` });
/* In fingering mode, a dashed ring shows which note a click would label. */
let hoverRaf = 0;
function fingerHover(e) {
  if (!S.fmode) return;
  const ov = e.currentTarget, cx = e.clientX, cy = e.clientY, onLabel = !!e.target.closest?.('.fing,.fing-edit');
  cancelAnimationFrame(hoverRaf);
  hoverRaf = requestAnimationFrame(() => {
    let ring = $('.fing-ring.hover', ov);
    const bl = S.api.boundsLookup;
    const r = $('#at').getBoundingClientRect(), x = cx - r.left, y = cy - r.top;
    const beat = !onLabel && bl ? beatAtPos(bl, x, y) : null;
    const note = beat?.notes.length ? (bl.getNoteAtPos(beat, x, y) || beat.notes[0]) : null;
    const b = note && noteBounds(beat, note);
    if (!b) { ring?.remove(); return; }
    if (!ring) { ring = h('div', { class: 'fing-ring hover' }); ov.append(ring); }
    placeRing(ring, b);
  });
}
/* The open label's box, a ring on its note and a dashed line between them (labels sit under the whole line,
   which can be far below the note). Keys: see fingerKey. */
function fingerEditBox(p) {
  const k = S.fedit, out = [];
  if (p.box) {
    const ring = h('div', { class: 'fing-ring' }); placeRing(ring, p.box); out.push(ring);
    const top = p.box.y + p.box.h + 3, gap = p.y - 2 - top;
    if (gap > 6) out.push(h('div', { class: 'fing-link', style: `left:${p.x}px;top:${top}px;height:${gap}px` }));
  }
  const existing = S.song.fingers.find(f => sameNote(f, k));
  const inp = h('input', {
    type: 'text', class: 'fing-edit', style: `left:${p.x}px;top:${p.y - 2}px`, value: existing?.text || '',
    placeholder: fingerKind() === 'drums' ? 'R' : erhuStyle() ? '一' : '1',
    title: k.single ? 'Type the new label: a digit saves at once · other text: Enter saves · Del removes it · Esc: keep it as it was'
      : 'A digit saves and goes to the next note · ← → move · + adds the string and fret (or the note name) · Del clears · Esc: close',
  });
  const fit = () => { inp.style.width = `calc(${Math.max(1, inp.value.length)}ch + 22px)`; };
  fit(); inp.addEventListener('input', fit);
  stopAt(inp);
  inp.addEventListener('keydown', e => fingerKey(e, inp));
  // a box opened for one label closes (and saves) when you click somewhere else
  inp.addEventListener('blur', () => setTimeout(() => {
    if (S.fedit === k && k.single && inp.isConnected && document.activeElement !== inp) closeFingerEdit(true);
  }, 0));
  out.push(inp);
  return out;
}
/* Keys in the label box. In fingering mode one key per note: a digit (R / L on drums) typed into an empty or fully
   selected box saves it and moves to the next note. A box opened by clicking a label outside the mode just closes. */
function fingerKey(e, inp) {
  const k = S.fedit; if (!k) return;
  const single = !!k.single, plain = !e.ctrlKey && !e.altKey && !e.metaKey;
  const whole = inp.value === '' || (inp.selectionStart === 0 && inp.selectionEnd === inp.value.length);
  const stop = () => { e.preventDefault(); e.stopPropagation(); };
  const zh = erhuStyle(), pre = zh && /^[内外]$/.test(inp.value); // 内 / 外 typed, waiting for its finger
  const setVal = v => { inp.value = v; inp.dispatchEvent(new Event('input')); inp.setSelectionRange(v.length, v.length); };
  if (zh && plain && /^[nw]$/i.test(e.key) && (whole || pre)) {
    stop(); const ch = e.key.toLowerCase() === 'n' ? '内' : '外';
    setVal(inp.value === ch ? '' : ch); return;
  }
  if (zh && plain && /^[lt]$/i.test(e.key) && (whole || pre)) {
    stop(); bowMark(k, e.key.toLowerCase() === 'l' ? alphaTab.model.PickStroke.Down : alphaTab.model.PickStroke.Up); return;
  }
  if (zh && plain && pre && /^[0-4]$/.test(e.key)) { // 内 + 3 -> 内三
    stop(); inp.value += ZH_FINGERS[+e.key];
    if (single) closeFingerEdit(true); else fingerStep(1);
    return;
  }
  if ((e.ctrlKey || e.metaKey) && /^[zy]$/i.test(e.key)) { stop(); undoMarks(e.key.toLowerCase() === 'y' || e.shiftKey); return; }
  if (plain && whole && (/^[0-9]$/.test(e.key) || (fingerKind() === 'drums' && /^[rl]$/i.test(e.key)))) {
    stop(); inp.value = zh && /^[0-4]$/.test(e.key) ? ZH_FINGERS[+e.key] : e.key.toUpperCase();
    if (single) closeFingerEdit(true); else fingerStep(1);
    return;
  }
  if (plain && whole && e.key === '+') {
    stop();
    const plusOf = t => /\+$/.test(t) ? t.slice(0, -1).trimEnd() : t + '+';
    if (!single && S.lastFing) togglePlus(S.lastFing); // the label just typed
    else if (inp.value.trim()) { inp.value = plusOf(inp.value.trim()); if (single) closeFingerEdit(true); else { commitFinger(inp.value); drawOverlay(); } }
    return;
  }
  if (!single && whole && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) { stop(); fingerStep(e.key === 'ArrowRight' ? 1 : -1); return; }
  if (e.key === 'Enter' || (e.key === 'Tab' && !single)) { stop(); if (single) closeFingerEdit(true); else fingerStep(e.shiftKey ? -1 : 1); return; }
  if (e.key === 'Delete' || (e.key === 'Backspace' && whole && inp.value)) {
    stop(); commitFinger(''); S.lastFing = null;
    if (single) closeFingerEdit(false); else drawOverlay();
    return;
  }
  // Backspace in an empty box goes back to the note before, to fix it
  if (!single && e.key === 'Backspace' && !inp.value) { stop(); fingerStep(-1); return; }
  if (e.key === 'Escape') { stop(); closeFingerEdit(!single); }
}
/* Close the label box, saving what is in it (save) or leaving the label as it was. */
function closeFingerEdit(save = true) {
  const k = S.fedit, inp = $('.fing-edit'); if (!k) return;
  if (save && inp) commitFinger(inp.value);
  S.fedit = null; S.lastFing = null; drawOverlay();
  if (S.fmode) offerRiffCopy(k.bar);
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
  if (!beat || !beat.notes.length) { if (S.fedit) closeFingerEdit(true); else toast('Click a note to label it (rests have no label).'); return; }
  const note = bl.getNoteAtPos(beat, x, y) || beat.notes[0];
  const prev = S.fedit, k = noteKey(beat, note);
  S.lastFing = null;
  openFingerEdit(k);
  if (prev && prev.bar !== k.bar) offerRiffCopy(prev.bar);
}
/* Open the box for a note's label. single: opened by clicking a label outside fingering mode, for just that one. */
function openFingerEdit(k, single = false) {
  const inp = $('.fing-edit');
  if (S.fedit && inp) commitFinger(inp.value);
  S.fedit = { track: k.track, staff: k.staff ?? 0, bar: k.bar, voice: k.voice, beat: k.beat, string: strOf(k.string) };
  if (k.pitch != null) S.fedit.pitch = k.pitch;
  if (single) { S.fedit.single = true; S.lastFing = null; }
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
  if (on && S.emode) setEditMode(false);
  if (on && Ink.on) setDrawMode(false);
  if (!on && S.fedit) { const inp = $('.fing-edit'); if (inp) commitFinger(inp.value); }
  S.fmode = on; S.fedit = null;
  document.body.classList.toggle('finger-mode', on);
  $('#btnFinger').classList.toggle('on', on);
  syncInkUi(); // the side bar's fingering button (fullscreen)
  if (on) {
    clearSelection();
    if (!Prefs.get('labels', true)) { Prefs.set('labels', true); syncViewUi(); ensureLabelSpace(); }
  }
  renderFingerBar(); renderSelection(); // the how-to strip on the sheet, and the panel's tips
  if (S.song && S.kind === 'tab') drawOverlay();
}
function toggleLabels() { Prefs.set('labels', !Prefs.get('labels', true)); syncViewUi(); if (S.kind === 'tab' && S.song) { ensureLabelSpace(); drawOverlay(); } }
/* Room under each line for the label row and the bar notes (alphaTab scales this padding with the zoom). */
const SPACE_STEP = 12, SPACE_MAX = 8; // View → Space between lines: extra room per step, and the most steps
function labelSpace() {
  let px = 10 + SPACE_STEP * Prefs.get('lineSpace', 0);
  const rec = S.song;
  if (rec && S.kind === 'tab' && showLabelsNow()) {
    if (hasFingers() && !labelsAboveStaff()) px += 8 + labelRow() * Math.max(1, labelStack(lastStaff()));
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
/* Room above each line for labels written above the staff (see labelsAboveStaff). */
const SYSTEM_PAD_TOP = 10; // alphaTab's own
function topLabelSpace() {
  if (!S.song || S.kind !== 'tab' || !showLabelsNow() || !labelsAboveStaff() || !hasFingers()) return 0;
  const pos = S.song.fingers.some(f => f.track === S.trackIdx && /^[内外]./.test(f.text)); // 内 / 外 over a finger: a little higher
  return 6 + labelRow() * (Math.max(1, labelStack(0)) + (pos ? 0.7 : 0));
}
function ensureLabelSpace(render = true) {
  const up = upperLabelSpace(), want = labelSpace(), top = topLabelSpace(), d = S.api.settings.display;
  if (d.systemPaddingBottom === want && d.lastNotationStaffPaddingBottom === up && d.systemPaddingTop === SYSTEM_PAD_TOP + top && d.firstSystemPaddingTop === top) return;
  d.systemPaddingBottom = want; d.lastNotationStaffPaddingBottom = up; d.systemPaddingTop = SYSTEM_PAD_TOP + top; d.firstSystemPaddingTop = top;
  S.api.updateSettings();
  if (render && S.score) S.api.render();
}
function setLineSpace(n) {
  n = clamp(n, 0, SPACE_MAX); Prefs.set('lineSpace', n); syncViewUi();
  if (S.kind === 'tab') ensureLabelSpace();
}
/* Labels and bar notes are drawn when switched on, except in a print made without them. */
const showLabelsNow = () => S.printOpts ? S.printOpts.labels : Prefs.get('labels', true);
