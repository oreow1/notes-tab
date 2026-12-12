/* notes-tab: the edit bar. One Edit mode (E, or G for fingering): click a note on the sheet, then change it from the
   bar docked under the sheet, never over the music. Four tabs (Tab / Shift+Tab switch them):
     Notes       the note, its length, ties, adding and deleting notes       (keys 1-7, 0, arrows, Del)
     Fingering   finger labels, 内 / 外, bowing                              (keys 0-4, N / W, L / T, Del)
     Marks       dynamics, hairpins, slurs, bowing, articulations, words      (keys L / T, S, A, .)
     Bars & key  key (1 = ?), time signature, adding and deleting bars, repeats and endings, sections (structure.js)
   Plain script (no build step); shares the page's globals with the other files, see core.js. */
'use strict';

const EDIT_TABS = [['notes', 'Notes'], ['finger', 'Fingering'], ['marks', 'Marks'], ['bars', 'Bars & key']];
S.etab = EDIT_TABS.some(t => t[0] === Prefs.get('editTab', 'notes')) ? Prefs.get('editTab', 'notes') : 'notes';
S.fpre = null; // 内 / 外 typed on the Fingering tab, waiting for its finger

/* Edit is open on the Fingering tab (what G, and the fullscreen side bar's fingering button, switch). */
const fingerTabOn = () => !!S.emode && S.etab === 'finger';

function setEditTab(t) {
  if (!EDIT_TABS.some(x => x[0] === t)) return;
  S.etab = t; S.fpre = null; Prefs.set('editTab', t);
  if (t === 'finger' && !Prefs.get('labels', true)) { Prefs.set('labels', true); syncViewUi(); ensureLabelSpace(); }
  drawOverlay();
}
function cycleEditTab(dir = 1) {
  const i = EDIT_TABS.findIndex(x => x[0] === S.etab);
  setEditTab(EDIT_TABS[(i + dir + EDIT_TABS.length) % EDIT_TABS.length][0]);
}

/* ---- undo: every change in the edit bar is one step of Ctrl+Z (labels too) ---- */
function editPushUndo() {
  const rec = S.song;
  if (EditHist.songId !== rec.id) Object.assign(EditHist, { songId: rec.id, undo: [], redo: [] });
  EditHist.undo.push(editSnap(rec)); if (EditHist.undo.length > 100) EditHist.undo.shift();
  EditHist.redo = [];
}

/* ---- Fingering tab ---- */
/* The label key of the picked note (null on a rest). */
function selLabelKey() {
  const beat = selBeat(), note = beat && selNote(beat);
  return note ? noteKey(beat, note) : null;
}
function setLabelAt(k, text) {
  const rec = S.song; text = (text || '').trim();
  const i = rec.fingers.findIndex(f => sameNote(f, k));
  if (!text && i < 0) return false;
  if (i >= 0 && rec.fingers[i].text === text) return false;
  editPushUndo();
  if (!text) rec.fingers.splice(i, 1);
  else if (i >= 0) rec.fingers[i].text = text;
  else rec.fingers.push({ id: uid(), ...k, text });
  saveSong(); ensureLabelSpace();
  return true;
}
/* Go on to the next (or previous) struck note, skipping rests and held notes; offer to copy a finished bar's labels. */
function stepNote(dir = 1) {
  const beat = selBeat(); if (!beat) return;
  const k = selLabelKey() || { track: S.nsel.track, staff: S.nsel.staff, bar: S.nsel.bar, voice: S.nsel.voice, beat: S.nsel.beat, string: null };
  const nk = nextNoteKey(k, dir); if (!nk) return;
  const nb = beatOf(nk); if (!nb) return;
  selectBeat(nb, noteOf(nb, nk));
  S.nselScroll = true;
  if (nk.bar !== k.bar) offerRiffCopy(k.bar);
}
function typeFinger(text) {
  const k = selLabelKey();
  if (!k) { toast('This is a rest: rests have no label.'); stepNote(1); drawOverlay(); return; }
  setLabelAt(k, text); S.lastFing = k; S.fpre = null;
  stepNote(1); drawOverlay();
}
async function typeFingerText() {
  const k = selLabelKey(); if (!k) { toast('Pick a note first (this is a rest).'); return; }
  const cur = S.song.fingers.find(f => sameNote(f, k));
  const v = await askText({ title: 'Label', label: 'Any text, e.g. 3- or 内三 or a string name', value: cur?.text || '', okText: 'Save', deleteText: cur ? 'Remove' : null });
  if (v == null) return;
  setLabelAt(k, v === '\u0000delete' ? '' : v); drawOverlay();
}
function togglePlusLabel() {
  const k = S.lastFing || selLabelKey(); if (!k) return;
  const f = S.song.fingers.find(x => sameNote(x, k)); if (!f) return;
  setLabelAt(k, /\+$/.test(f.text) ? f.text.slice(0, -1).trimEnd() : f.text + '+'); drawOverlay();
}
function fingerTabKey(e) {
  const key = e.key, zh = erhuStyle(), kind = fingerKind();
  if (zh && /^[nw]$/i.test(key)) { const ch = key.toLowerCase() === 'n' ? '内' : '外'; S.fpre = S.fpre === ch ? null : ch; drawOverlay(); return true; }
  if (/^[lt]$/i.test(key) && kind !== 'drums' && kind !== 'fret') { editBow(key.toLowerCase() === 'l' ? alphaTab.model.PickStroke.Down : alphaTab.model.PickStroke.Up); return true; }
  if (kind === 'drums' && /^[rl]$/i.test(key)) { typeFinger(key.toUpperCase()); return true; }
  if (/^[0-9]$/.test(key)) { typeFinger(zh && /^[0-4]$/.test(key) ? (S.fpre || '') + ZH_FINGERS[+key] : key); return true; }
  if (key === '+') { togglePlusLabel(); return true; }
  if (key === 'Enter') { typeFingerText(); return true; }
  if (key === 'Delete' || key === 'Backspace') {
    const k = selLabelKey(), has = k && S.song.fingers.some(f => sameNote(f, k));
    if (has) { setLabelAt(k, ''); drawOverlay(); } else if (key === 'Backspace') { stepNote(-1); drawOverlay(); }
    return true;
  }
  if (key === 'ArrowLeft' || key === 'ArrowRight') { stepNote(key === 'ArrowLeft' ? -1 : 1); drawOverlay(); return true; }
  return false;
}
function marksTabKey(e) {
  const k = e.key.toLowerCase(), PS = alphaTab.model.PickStroke;
  if (k === 'l' || k === 't') { editBow(k === 'l' ? PS.Down : PS.Up); return true; }
  if (k === 's') { editSlur(); return true; }
  if (k === 'a') { editAccent(); return true; }
  if (k === '.') { editStaccato(); return true; }
  return moveKey(e);
}
function moveKey(e) {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return false;
  const b = selBeat(), nb = e.key === 'ArrowLeft' ? b?.previousBeat : b?.nextBeat;
  if (nb) { selectBeat(nb, nb.notes[0] || null); S.nselScroll = true; drawOverlay(); }
  return true;
}

/* ---- drawing: the ring on the sheet, and the bar under it ---- */
/* The ring around the picked note (and the run up to a Shift+clicked note) on the sheet. */
function drawNoteRing(ov) {
  const beat = selBeat(); if (!S.emode || !beat) return null;
  const bl = S.api.boundsLookup, note = selNote(beat);
  const b = note ? noteBounds(beat, note) : bl.findBeat(beat)?.visualBounds; if (!b) return null;
  const ring = h('div', { class: 'fing-ring' }); placeRing(ring, b, 4); ov.append(ring);
  const run = selRun(beat);
  if (run.length > 1) for (const rb of run) { const vb = bl.findBeat(rb)?.visualBounds; if (vb && rb !== beat) { const r = h('div', { class: 'fing-ring run' }); placeRing(r, vb, 1); ov.append(r); } }
  if (S.nselScroll) { S.nselScroll = false; keepInView(null, ring); } // typing or arrows ran on past the screen
  return ring;
}
function npBtn(label, title, fn, on = false, cls = '') {
  const el = h('button', { class: 'np-k' + (on ? ' on' : '') + (cls ? ' ' + cls : ''), title, type: 'button' }, ...[label].flat());
  el.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); });
  el.addEventListener('click', e => { e.stopPropagation(); fn(); });
  return el;
}
const npCap = t => h('span', { class: 'np-cap' }, t);
const npGap = () => h('span', { class: 'np-gap' });
const npSep = () => h('span', { class: 'np-sep' });

function renderEditDock() {
  const dock = $('#editDock'); if (!dock) return;
  const on = !!S.emode && S.kind === 'tab' && !!S.score;
  const wrap = dock.closest('.sheet-wrap');
  if (!on) { if (!dock.hidden) { dock.hidden = true; wrap.classList.remove('editing'); } return; }
  const beat = selBeat(), note = beat ? selNote(beat) : null, k = S.nsel;
  const where = beat ? `Bar ${k.bar + 1} · ${note ? 'note ' + (beat.index + 1) : 'rest'}` : 'Click a note on the sheet';
  const tabs = h('div', { class: 'ed-tabs' },
    ...EDIT_TABS.map(([id, name]) => npBtn(name, `${name} (Tab switches)`, () => setEditTab(id), S.etab === id, 'ed-tab')),
    h('span', { class: 'ed-where' }, where),
    npGap(),
    npBtn('▶ Bar', 'Play just this bar', playEditBar),
    npBtn('↶', 'Undo (Ctrl+Z)', () => editUndo()), npBtn('↷', 'Redo (Ctrl+Y)', () => editUndo(true)),
    npBtn('Done', 'Stop editing (E or Esc)', () => setEditMode(false), false, 'ed-done'));
  const body = h('div', { class: 'ed-body' });
  const hint = h('div', { class: 'np-hint' });
  if (S.etab === 'bars') renderBarsTab(body, hint, beat);
  else if (!beat) { body.append(h('span', { class: 'muted small' }, 'Click a note on the sheet to pick it. Shift+click another note to pick a run (for slurs and hairpins).')); hint.textContent = 'Tab switches between Notes, Fingering, Marks and Bars & key · E or Esc closes'; }
  else if (S.etab === 'notes') renderNotesTab(body, hint, beat, note);
  else if (S.etab === 'finger') renderFingerTab(body, hint, beat, note);
  else renderMarksTab(body, hint, beat, note);
  const kids = [tabs, body, hint];
  // a bar that no longer adds up to its time signature says so (in beats of the time signature)
  if (beat) {
    const mb = beat.voice.bar.masterBar, want = mb.calculateDuration(), have = beat.voice.beats.reduce((t, x) => t + (x.playbackDuration || 0), 0);
    if (want > 0 && Math.abs(have - want) > 1) {
      const unit = 3840 / mb.timeSignatureDenominator, fmt = v => String(Math.round(v / unit * 100) / 100).replace('.5', '½').replace(/^0½$/, '½');
      kids.push(h('div', { class: 'np-warn' }, `Bar ${k.bar + 1} has ${fmt(have)} beats; ${mb.timeSignatureNumerator}/${mb.timeSignatureDenominator} needs ${mb.timeSignatureNumerator}. ` + (have > want ? 'Shorten or delete a note.' : 'Lengthen a note or add one.')));
    }
  }
  dock.replaceChildren(...kids);
  if (dock.hidden) dock.hidden = false;
  wrap.classList.add('editing');
  wrap.style.setProperty('--dock-h', dock.offsetHeight + 'px');
}
function renderNotesTab(body, hint, beat, note) {
  const k = S.nsel, jp = jianpuMode() !== 'off', t = tonicAt(k.bar);
  const cur = note ? degreeOf(note.realValue, k.bar) : null;
  const degLabel = d => jp ? String(d + 1) : LETTERS[(t + SCALE_STEPS[d]) % 12];
  body.append(
    npCap(note ? 'Note' : 'Rest →'),
    ...SCALE_STEPS.map((_, d) => npBtn(degLabel(d), note ? `Change it to ${degLabel(d)} (${d + 1})` : `Put a ${degLabel(d)} here (${d + 1})`, () => editDegree(d), cur?.d === d && !cur.acc)),
    npBtn(jp ? '0' : 'rest', note ? 'Make it a rest (0)' : 'It is a rest', () => { if (note) editDelete(); }, !note),
    npBtn('·↑', 'An octave higher (↑)', () => editShift(12)), npBtn('·↓', 'An octave lower (↓)', () => editShift(-12)),
    npBtn('♯', 'A semitone higher, written as a sharp', () => editShift(1, 1), cur?.acc === 1), npBtn('♭', 'A semitone lower, written as a flat', () => editShift(-1, -1)));
  // the same note on another string: every place on the neck it can be played, lowest string first
  const spots = stringSpots(note);
  if (spots.length) body.append(npSep(), npCap('String'),
    ...spots.map(p => npBtn([p.name, h('small', {}, String(p.f))], note.string === p.s
      ? `On the ${p.name} string, fret ${p.f}` + (spots.length < 2 ? ' (the only place for this note)' : '')
      : `Play it on the ${p.name} string, fret ${p.f} (Shift+↑ / Shift+↓)`, () => editString(p.s), note.string === p.s, 'np-str')));
  body.append(
    npSep(), npCap('Length'),
    ...LENGTHS.map(([d, sym, frac, name]) => npBtn([sym, h('small', {}, frac)], name, () => editLength(d), beat.duration === d, 'np-len')),
    npBtn('·', 'Dotted (half as long again)', editDot, beat.dots > 0),
    npBtn('⌒', note?.isTieDestination ? 'Tied to the note before (held, not played again): click to untie' : 'Tie it to the same note right before (held, not played again)', editTie, !!note?.isTieDestination),
    npSep(),
    npBtn('+ Before', 'Add a note before this one (the bar gets longer)', () => editAdd(false)),
    npBtn('+ After', 'Add a note after this one (the bar gets longer)', () => editAdd(true)),
    npBtn('+ Chord', 'Add a note on the same beat, a third above (then pick the note you want)', editChord),
    npBtn(note ? 'Delete' : 'Remove rest', note ? 'Turn it into a rest; the bar keeps its length (Del)' : 'Take this rest out of the bar (Del)', editDelete, false, 'np-del'));
  hint.textContent = 'Keys: 1–7 the note, then on to the next · 0 rest · ← → move · ↑ ↓ octave' + (spots.length ? ' · Shift+↑ ↓ same note, next string' : '') + ' · Del · Tab: next tab · Esc';
}
function renderFingerTab(body, hint, beat, note) {
  const zh = erhuStyle(), kind = fingerKind(), PS = alphaTab.model.PickStroke;
  const k = note ? noteKey(beat, note) : null, cur = k ? S.song.fingers.find(f => sameNote(f, k))?.text || '' : '';
  const digits = kind === 'keys' ? [1, 2, 3, 4, 5] : [0, 1, 2, 3, 4];
  body.append(npCap(note ? 'Finger' : 'Rest'),
    ...(kind === 'drums'
      ? ['R', 'L'].map(x => npBtn(x, `${x} hand (${x})`, () => typeFinger(x), cur === x))
      : digits.map(d => { const lab = zh ? (S.fpre || '') + ZH_FINGERS[d] : String(d); return npBtn(lab, `${d === 0 ? 'Open string' : 'Finger ' + d} (${d})`, () => typeFinger(lab), cur === lab); })));
  if (zh) body.append(npSep(), npBtn('内', 'Inner string: then type the finger (N)', () => { S.fpre = S.fpre === '内' ? null : '内'; drawOverlay(); }, S.fpre === '内'),
    npBtn('外', 'Outer string: then type the finger (W)', () => { S.fpre = S.fpre === '外' ? null : '外'; drawOverlay(); }, S.fpre === '外'));
  if (kind !== 'drums' && kind !== 'fret') body.append(npSep(),
    npBtn('拉 ⊓', '拉 down-bow (L)', () => editBow(PS.Down), beat.pickStroke === PS.Down),
    npBtn('推 V', '推 up-bow (T)', () => editBow(PS.Up), beat.pickStroke === PS.Up));
  body.append(npSep(),
    kind !== 'drums' ? npBtn('+', kind === 'fret' ? 'Also show the string and fret on the label just typed (+)' : 'Also show the note name on the label just typed (+)', togglePlusLabel) : '',
    npBtn('Text…', 'Type any text as the label (Enter)', typeFingerText, false),
    npBtn('Clear', 'Remove this note’s label (Del)', () => { if (k) { setLabelAt(k, ''); drawOverlay(); } }, false, 'np-del'),
    npSep(),
    npBtn('◀', 'Previous note (←)', () => { stepNote(-1); drawOverlay(); }), npBtn('▶', 'Next note (→)', () => { stepNote(1); drawOverlay(); }),
    h('span', { class: 'ed-cur' }, cur ? `Label: ${cur}` : note ? 'No label' : ''));
  hint.textContent = zh
    ? 'Keys: 0–4 open, 一 二 三 四 (saves and goes on) · N / W 内 / 外 first · L / T 拉 / 推 · ← → move · Del clears · Enter: any text · Tab: next tab'
    : kind === 'drums' ? 'Keys: R / L hand, or a number (saves and goes on) · ← → move · Del clears · Enter: any text · Tab: next tab'
    : `Keys: ${digits[0]}–${digits[digits.length - 1]} finger (saves and goes on) · + adds the ${kind === 'fret' ? 'string and fret' : 'note name'} · ← → move · Del clears · Enter: any text · Tab: next tab`;
}
function renderMarksTab(body, hint, beat, note) {
  const PS = alphaTab.model.PickStroke, CT = alphaTab.model.CrescendoType, run = selRun(beat);
  body.append(npCap(run.length > 1 ? `${run.length} notes` : 'Dynamic'),
    ...DYNS.map(([name, v]) => npBtn(name, `Dynamic ${name} from here on (again: off)`, () => editDynamic(v), beat.dynamics === v && !!beat.showDynamics, 'np-dyn')),
    npBtn('cresc', 'Crescendo hairpin over the picked notes (Shift+click the last one first)', () => editHairpin(CT.Crescendo), beat.crescendo === CT.Crescendo),
    npBtn('dim', 'Diminuendo hairpin over the picked notes (Shift+click the last one first)', () => editHairpin(CT.Decrescendo), beat.crescendo === CT.Decrescendo),
    npSep(),
    npBtn('⌒ Slur', note?.slurDestination || note?.slurOrigin ? 'Take the slur off this note (S)' : 'Slur to the note you Shift+click (S)', editSlur, !!(note?.slurDestination || note?.slurOrigin)),
    npBtn('拉 ⊓', '拉 down-bow (L)', () => editBow(PS.Down), beat.pickStroke === PS.Down),
    npBtn('推 V', '推 up-bow (T)', () => editBow(PS.Up), beat.pickStroke === PS.Up),
    npSep(),
    npBtn('stacc.', 'Staccato (.)', editStaccato, !!note?.isStaccato),
    npBtn('>', 'Accent (A)', editAccent, note?.accentuated === alphaTab.model.AccentuationType.Normal),
    npBtn('ten.', 'Tenuto', editTenuto, note?.accentuated === alphaTab.model.AccentuationType.Tenuto),
    npBtn('vib.', 'Vibrato', editVibrato, note?.vibrato > 0),
    npBtn('slide', 'Slide into the next note (a shift)', editSlide, !!note?.slideOutType),
    npBtn('ferm.', 'Fermata over this note', editFermata, !!beat.voice.bar.masterBar.fermata?.has(beat.playbackStart)),
    npBtn('Words…', beat.text ? `Words here: ${beat.text}` : 'Words over the staff here (回忆地, rit. …)', editWords, !!beat.text));
  hint.textContent = 'Shift+click a later note to pick a run (slurs, hairpins, bowing on several notes) · Keys: S slur · L / T 拉 / 推 · A accent · . staccato · ← → move · Tab: next tab';
}

/* ---- keys while editing (the page's key handler calls this first) ---- */
function editKey(e) {
  if (!S.emode || e.ctrlKey || e.metaKey || e.altKey) return false;
  if (e.key === 'Tab') { cycleEditTab(e.shiftKey ? -1 : 1); return true; }
  if (e.key === 'Escape') {
    if (S.fpre) S.fpre = null;
    else if (S.nselTo) S.nselTo = null;
    else if (S.nsel) S.nsel = null;
    else { setEditMode(false); return true; }
    drawOverlay(); return true;
  }
  if (!S.nsel) return false;
  if (S.etab === 'finger') return fingerTabKey(e);
  if (S.etab === 'marks') return marksTabKey(e);
  if (S.etab === 'bars') return moveKey(e);
  const k = e.key;
  if (/^[1-7]$/.test(k)) { if (editDegree(+k - 1)) editNext(); return true; } // out of range: stay on it
  if (k === '0') { if (selNote()) editDelete(); editNext(); return true; }
  if (k === 'Delete' || k === 'Backspace') { editDelete(); return true; }
  if (k === 'ArrowUp' || k === 'ArrowDown') {
    if (e.shiftKey) editStringStep(k === 'ArrowUp' ? 1 : -1); // same note, next higher / lower string
    else editShift(k === 'ArrowUp' ? 12 : -12);
    return true;
  }
  return moveKey(e);
}
