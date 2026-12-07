'use strict';
/* ==================================================================
   Edit notes: add, change and delete notes in the score itself.
   Press Edit (E), click a note: a small palette opens right above it.
   Each change is saved into the song (as a Guitar Pro 7 file; the file you opened is kept as the original),
   and fingering labels on the bar move along with their notes.
   ================================================================== */
const SCALE_STEPS = [0, 2, 4, 5, 7, 9, 11];        // 1 2 3 4 5 6 7 above the key's do
const LETTERS = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
// the note symbol with its fraction under it (readable even where a font lacks the symbols)
const LENGTHS = [[1, '𝅝', '1', 'Whole'], [2, '𝅗𝅥', '½', 'Half'], [4, '♩', '¼', 'Quarter'], [8, '♪', '⅛', 'Eighth'], [16, '𝅘𝅥𝅯', '1/16', 'Sixteenth']];
const EditHist = { songId: null, undo: [], redo: [] };
/* An undo step: the song file (and the original it came from), its labels, and the picked note. */
const editSnap = rec => ({ file: rec.file, fileOrig: rec.fileOrig, pitched: rec.pitched, look: rec.look, keep: rec.keep, fingers: JSON.stringify(rec.fingers), sel: S.nsel ? { ...S.nsel } : null });
function editRestoreSnap(rec, st) {
  rec.file = st.file; rec.fingers = JSON.parse(st.fingers); S.nsel = st.sel;
  if (st.fileOrig) { rec.fileOrig = st.fileOrig; rec.pitched = st.pitched; rec.look = st.look; rec.keep = st.keep; } else { delete rec.fileOrig; delete rec.pitched; delete rec.look; delete rec.keep; }
}

/* The selected note: where it is in the score, and which note of a chord (pitch; null on a rest). */
function selBeat(k = S.nsel) {
  if (!k || !S.score) return null;
  const v = S.score.tracks[k.track]?.staves[k.staff]?.bars[k.bar]?.voices[k.voice];
  return v?.beats[k.beat] || null;
}
function selNote(beat = selBeat()) {
  if (!beat || S.nsel.pitch == null) return null;
  return beat.notes.find(n => n.realValue === S.nsel.pitch) || beat.notes[0] || null;
}
function selectBeat(beat, note = null) {
  const v = beat.voice, bar = v.bar;
  S.nsel = { track: bar.staff.track.index, staff: bar.staff.index, bar: bar.index, voice: v.index, beat: beat.index, pitch: note ? note.realValue : null };
  S.nselTo = null;
}

/* Do of the key at a bar (jianpu 1), as a pitch class. Minor keys use their relative major, like the "1 = G" line. */
function tonicAt(bar) {
  const mb = S.score.masterBars[bar] || S.score.masterBars[0];
  return (((mb?.keySignature || 0) * 7) % 12 + 12) % 12;
}
/* Which scale step (0-6) a pitch is, and how far it is sharpened from it (0 or +1). */
function degreeOf(midi, bar) {
  const rel = ((midi - tonicAt(bar)) % 12 + 12) % 12;
  let d = SCALE_STEPS.indexOf(rel), acc = 0;
  if (d < 0) { d = SCALE_STEPS.indexOf(rel - 1); acc = 1; }
  return { d, acc };
}
/* A pitch near which a new note should land: the selected note, else the nearest note before it in the part. */
function refPitch(beat) {
  for (let b = beat; b; b = b.previousBeat) if (b.notes.length) return b.notes[0].realValue;
  for (let b = beat; b; b = b.nextBeat) if (b.notes.length) return b.notes[0].realValue;
  return 67;
}
/* Set a note's pitch. On a stringed part it stays on its string up to fret 12, else goes to the string with the lowest fret. */
function setPitch(note, midi, acc = 0) {
  // the notes it is held into (tied after it) change with it, so the tie stays
  const held = [];
  for (let d = note.tieDestination; d && held.length < 64; d = d.tieDestination) held.push(d);
  note.isTieDestination = false;
  if (!pitchOne(note, midi, acc)) return false;
  for (const d of held) { pitchOne(d, midi, acc); if (note.isStringed) { d.string = note.string; d.fret = note.fret; } }
  return true;
}
function pitchOne(note, midi, acc) {
  note.accidentalMode = acc > 0 ? alphaTab.model.NoteAccidentalMode.ForceSharp : acc < 0 ? alphaTab.model.NoteAccidentalMode.ForceFlat : alphaTab.model.NoteAccidentalMode.Default;
  if (note.isStringed) {
    const n = note.beat.voice.bar.staff.tuning.length, cur = note.string;
    const taken = s => note.beat?.notes.some(o => o !== note && o.string === s); // a chord's other notes keep their strings
    const fretOn = s => { note.string = s; return midi - note.stringTuning; };
    let best = null;
    if (cur > 0 && !taken(cur)) { const f = fretOn(cur); if (f >= 0 && f <= 12) best = [cur, f]; } // same string, unless it gets high up the neck
    if (!best) for (let s = 1; s <= n; s++) { if (taken(s)) continue; const f = fretOn(s); if (f >= 0 && f <= 24 && (!best || f < best[1])) best = [s, f]; }
    if (!best) { note.string = cur; return false; }
    note.string = best[0]; note.fret = best[1];
    return true;
  }
  note.octave = Math.floor(midi / 12); note.tone = midi % 12;
  return true;
}
function newNote(beat, midi) {
  const n = new alphaTab.model.Note();
  if (beat.voice.bar.staff.tuning?.length) { n.string = 1; n.fret = 0; } // a string for now: setPitch picks a free one
  beat.addNote(n);
  if (!setPitch(n, midi)) { beat.removeNote(n); return null; }
  return n;
}
function insertBeatAt(voice, idx, nb) {
  if (idx > 0) voice.insertBeat(voice.beats[idx - 1], nb);
  else { voice.beats.unshift(nb); nb.voice = voice; voice.beats.forEach((b, i) => { b.index = i; }); }
}
/* Fingering labels on the edited bar follow their notes. */
function moveLabels(fn) {
  const k = S.nsel, rec = S.song;
  rec.fingers = rec.fingers.filter(f => {
    if (f.track !== k.track || (f.staff ?? 0) !== k.staff || f.bar !== k.bar || f.voice !== k.voice) return true;
    return fn(f) !== false;
  });
}

/* A Guitar Pro file gives every part strings, so a part without them (erhu, voice, piano read as notes) would come
   back as a guitar. rec.pitched lists those parts; after reading an edited file their notes become plain pitches again. */
function pitchedTracks(score) {
  return score.tracks.map((t, i) => t.staves.every(st => !st.isPercussion && !st.tuning?.length) ? i : -1).filter(i => i >= 0);
}
function unstringTracks(score, list) {
  for (const i of list || []) for (const st of score.tracks[i]?.staves || []) {
    if (!st.tuning?.length) continue;
    for (const bar of st.bars) for (const v of bar.voices) for (const b of v.beats) for (const n of b.notes) {
      if (!(n.string > 0)) continue;
      const m = n.realValue;
      n.string = NaN; n.fret = NaN; n.octave = Math.floor(m / 12); n.tone = m % 12;
    }
    st.stringTuning.tunings = [];
    if (st.stringTuning.name != null) st.stringTuning.name = '';
  }
  return score;
}
/* What the opened file showed that a Guitar Pro file loses: its own bar numbers, and dynamics written only where
   they change (a Guitar Pro file shows every one, so an "f" nobody wrote would appear at the start). */
function eachVoiceBeats(score, fn) {
  for (const t of score.tracks) for (const st of t.staves) {
    const n = Math.max(0, ...st.bars.map(b => b.voices.length));
    for (let vi = 0; vi < n; vi++) { let prev = null; for (const bar of st.bars) for (const b of bar.voices[vi]?.beats || []) { if (b.isEmpty) continue; fn(b, prev); prev = b; } }
  }
}
const dynChanges = (b, prev) => !!prev && b.dynamics !== prev.dynamics;
function fileLook(score) {
  let onlyChanges = true;
  eachVoiceBeats(score, (b, prev) => { if (!!b.showDynamics !== dynChanges(b, prev)) onlyChanges = false; });
  return { dynChanges: onlyChanges, nums: score.masterBars.map(m => m.customBarNumber ?? null), texts: score.masterBars.map(m => m.customBarNumberText ?? null) };
}
function applyFileLook(score, look) {
  if (!look) return score;
  if (look.dynChanges) eachVoiceBeats(score, (b, prev) => { b.showDynamics = dynChanges(b, prev); });
  score.masterBars.forEach((m, i) => {
    if (look.nums?.[i] != null) m.customBarNumber = look.nums[i];
    if (look.texts?.[i] != null) m.customBarNumberText = look.texts[i];
  });
  // count the bar numbers again the way alphaTab does while reading a file (a pickup bar has none)
  let n = 1;
  for (const m of score.masterBars) { if (m.isAnacrusis) m.U = NaN; else { if (m.customBarNumber !== undefined) n = m.customBarNumber; m.U = n++; } }
  return score;
}
/* Slurs and slides: a Guitar Pro 7 file has no slurs (and loses some slides), so they are kept beside it in rec.keep,
   read from the score as it is after each change (so they move with the notes) and put back when the file is read. */
function keptMarks(score) {
  const live = n => { const b = n?.beat, v = b?.voice; return !!v && v.beats[b.index] === b && b.notes.includes(n); };
  const at = n => { const b = n.beat, v = b.voice, bar = v.bar; return [bar.staff.track.index, bar.staff.index, bar.index, v.index, b.index, b.notes.indexOf(n)]; };
  const out = [];
  for (const t of score.tracks) for (const st of t.staves) for (const bar of st.bars) for (const v of bar.voices) for (const b of v.beats) for (const n of b.notes) {
    if (n.slurDestination && live(n.slurDestination)) out.push({ k: 'slur', at: at(n), to: at(n.slurDestination) });
    // a slide to another note needs that note (the player reads its pitch); a slide without one is dropped
    if (n.slideOutType && (!n.slideTarget || live(n.slideTarget))) out.push({ k: 'out', at: at(n), v: n.slideOutType, to: n.slideTarget ? at(n.slideTarget) : null });
    if (n.slideInType) out.push({ k: 'in', at: at(n), v: n.slideInType });
  }
  return out;
}
function applyKeptMarks(score, list) {
  const find = a => score.tracks[a[0]]?.staves[a[1]]?.bars[a[2]]?.voices[a[3]]?.beats[a[4]]?.notes[a[5]] || null;
  for (const m of list || []) {
    const n = find(m.at); if (!n) continue;
    if (m.k === 'slur') { const d = find(m.to); if (d && d !== n) { n.slurDestination = d; d.slurOrigin = n; d.isSlurDestination = true; } }
    else if (m.k === 'out') { const d = m.to ? find(m.to) : null; if (!d && (m.to || m.v === 1 || m.v === 2)) continue; /* shift and legato slides go to a note */ n.slideOutType = m.v; if (d) { n.slideTarget = d; d.slideOrigin = n; } }
    else if (m.k === 'in') n.slideInType = m.v;
  }
  return score;
}
/* Run one change on the score, save it, and show it again. Returns true if it was made.
   at: the note to change (Fingering mode's label box), else the note picked in Edit. */
function editScore(change, labels = null, at = null) {
  const rec = S.song, beat = selBeat(at || S.nsel); if (!rec || !beat) return;
  if (EditHist.songId !== rec.id) Object.assign(EditHist, { songId: rec.id, undo: [], redo: [] });
  const before = editSnap(rec);
  let ok;
  try { ok = change(beat); } catch (e) { console.error(e); toast('That change could not be made: ' + e.message, true); reloadScore(rec.file); return; }
  if (ok === false) return;
  if (labels) moveLabels(labels);
  let bytes;
  try { bytes = new alphaTab.exporter.Gp7Exporter().export(S.score, S.api.settings); }
  catch (e) { console.error(e); toast('The change could not be saved: ' + e.message, true); reloadScore(rec.file); return; }
  EditHist.undo.push(before); if (EditHist.undo.length > 100) EditHist.undo.shift(); EditHist.redo = [];
  if (!rec.fileOrig) { rec.fileOrig = rec.file; rec.pitched = pitchedTracks(S.score); rec.look = fileLook(S.score); } // the file you opened, to go back to
  rec.keep = keptMarks(S.score);
  rec.file = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  saveSong(); renderSelection(); // the panel offers to go back to the original from the first change on
  reloadScore(rec.file, true);
  return true;
}
/* Read the song file again and draw it, keeping the place on the page, the recording and its sync. */
function reloadScore(file, play = false) {
  const api = S.api;
  let sc;
  try { sc = alphaTab.importer.ScoreLoader.loadScoreFromBytes(new Uint8Array(file), api.settings); }
  catch (e) { toast('The song could not be read again: ' + e.message, true); return; }
  if (S.song.fileOrig) { unstringTracks(sc, S.song.pitched); applyFileLook(sc, S.song.look); applyKeptMarks(sc, S.song.keep); }
  if (S.playing) api.stop();
  const bt = S.score?.backingTrack, top = $('#sheetScroll').scrollTop;
  if (bt) sc.backingTrack = bt;
  S.score = sc; const heard = play ? selBeat() : null; S.tlCache = null; S.tempoCache = null; S.beatMap = null; S.repeatOrig = null; S.bpmShown = null;
  applyStaveProfile(false);
  if (S.source === 'audio') { applyRepeatSkips(S.song.sync?.skips || []); applySyncPoints(); }
  api.renderScore(sc, [S.trackIdx]);
  // put the page back where it was once it is drawn, and let you hear the changed note
  const done = () => {
    api.postRenderFinished.off?.(done);
    $('#sheetScroll').scrollTop = top;
    if (S.nselScrollAfterDraw) { S.nselScrollAfterDraw = false; S.nselScroll = true; drawOverlay(); } // typing moved on while it was drawn
    if (heard?.notes.length && S.source === 'synth') try { api.playBeat?.(heard); } catch { /* no sound is fine */ }
  };
  api.postRenderFinished.on(done);
}

/* ---- the changes the palette makes ---- */
/* Change the picked note's pitch (or put a note on a rest): pick(beat, note) gives the new pitch. Its label goes with it. */
function editPitch(pick, acc = 0) {
  const k = S.nsel; let old = null, now = null;
  return editScore(beat => {
    const note = selNote(beat), midi = pick(beat, note); if (midi == null) return false;
    if (note) {
      old = { p: note.realValue, s: note.string };
      if (!setPitch(note, midi, acc)) { toast('That note is out of range on this part.'); return false; }
      now = { p: note.realValue, s: note.string };
    } else if (!newNote(beat, midi)) { toast('That note is out of range on this part.'); return false; }
    k.pitch = (note || beat.notes[beat.notes.length - 1]).realValue;
  }, f => {
    if (!old || f.beat !== k.beat) return;
    if (f.pitch != null && f.pitch === old.p) f.pitch = now.p;
    else if (f.pitch == null && f.string === old.s && old.s > 0) f.string = now.s;
  });
}
function editDegree(d) {
  const t = tonicAt(S.nsel.bar);
  return editPitch((beat, note) => {
    const ref = note ? note.realValue : refPitch(beat);
    let best = null;
    for (let o = -2; o <= 10; o++) { const m = t + SCALE_STEPS[d] + 12 * o; if (best == null || Math.abs(m - ref) < Math.abs(best - ref)) best = m; }
    return best;
  });
}
function editShift(semi, acc = 0) {
  editPitch((beat, note) => { if (!note) { toast('Pick a note first (this is a rest).'); return null; } return note.realValue + semi; }, acc);
}
/* Tie: the note is held on from the same note right before it instead of played again (or untie it). */
function editTie() {
  editScore(beat => {
    const note = selNote(beat); if (!note) { toast('Pick a note first (this is a rest).'); return false; }
    if (note.isTieDestination) { note.isTieDestination = false; return; }
    const prev = beat.previousBeat?.notes.find(n => n.realValue === note.realValue);
    if (!prev) { toast('A tie needs the same note right before it. Change this one or the one before first.'); return false; }
    if (note.isStringed) { note.string = prev.string; note.fret = prev.fret; }
    note.isTieDestination = true;
  });
}
/* + Chord: another note on the same beat, a third above the top one (then pick the note you want). */
function editChord() {
  const k = S.nsel, t = tonicAt(k.bar);
  editScore(beat => {
    if (!beat.notes.length) { toast('This is a rest: pick a note for it first.'); return false; }
    const top = Math.max(...beat.notes.map(n => n.realValue)), { d } = degreeOf(top, k.bar);
    let m = t + SCALE_STEPS[(d + 2) % 7]; while (m <= top) m += 12;
    const n = newNote(beat, m);
    if (!n) { toast('No room for another note here on this part.'); return false; }
    k.pitch = n.realValue;
  });
}
/* ▶ Bar: play just the bar being edited (from its first time through), then stop back at its start. */
function playEditBar() {
  const k = S.nsel; if (!k) return;
  let tl; try { tl = timelineCached(); } catch { return; }
  const b = tl.find(x => x.index === k.bar); if (!b || !S.ready) return;
  const api = S.api;
  cancelCountIn(); if (S.playing) api.pause();
  if (S.source === 'audio') toast('This plays your recording. Switch to Synth in the Sound menu to hear your changed notes.');
  api.tickPosition = b.startTick;
  S.barPlay = { start: b.startTick, end: b.endTick };
  api.play();
}
/* Called as the player moves: stop at the end of the bar ▶ Bar started. */
function barPlayCheck(tick) {
  const p = S.barPlay; if (!p || tick < p.end - 10) return;
  S.barPlay = null; S.api.pause();
  setTimeout(() => { if (!S.playing) S.api.tickPosition = p.start; }, 120); // after the player has settled from the pause
}
/* Length and dot keep the bar full: a longer note takes its time from the notes after it, a shorter one leaves a rest. */
const ticksOf = (dur, dots) => 3840 / dur * (dots === 2 ? 1.75 : dots === 1 ? 1.5 : 1);
/* A length in ticks as plain or dotted note values, longest first (e.g. 3 eighths -> a dotted quarter). */
function piecesFor(t) {
  const out = [];
  for (const d of [1, 2, 4, 8, 16, 32]) {
    const p = 3840 / d;
    if (d < 32 && t >= p * 1.5 - 1) { out.push([d, 1]); t -= p * 1.5; }
    while (t >= p - 1) { out.push([d, 0]); t -= p; }
  }
  return out;
}
/* Beats that hold the same notes on (tied copies), or rests, to fill a length after a beat. */
function fillAfter(voice, idx, ticks, like = null) {
  for (const [d, dots] of piecesFor(ticks)) {
    const nb = new alphaTab.model.Beat(); nb.duration = d; nb.dots = dots;
    insertBeatAt(voice, idx, nb);
    for (const n of like?.notes || []) { const c = newNote(nb, n.realValue); if (c) { c.isTieDestination = true; if (n.isStringed) { c.string = n.string; c.fret = n.fret; } } }
    idx++;
  }
}
/* A tie needs the same note right before it: drop ties that lost theirs. */
function fixTies(voice) {
  voice.beats.forEach((b, i) => { if (i) for (const n of b.notes) if (n.isTieDestination && !voice.beats[i - 1].notes.some(m => m.realValue === n.realValue)) n.isTieDestination = false; });
}
function setLength(dur, dots) {
  const k = S.nsel; let map = null; S.nselTo = null; // beats move: the run starts over
  editScore(beat => {
    if (beat.duration === dur && beat.dots === dots) return false;
    const v = beat.voice, bar = v.bar, before = [...v.beats];
    if (v.beats.some(b => b.hasTuplet)) { beat.duration = dur; beat.dots = dots; return; } // triplets: just this note
    const was = ticksOf(beat.duration, beat.dots), now = ticksOf(dur, dots);
    if (now < was) {
      beat.duration = dur; beat.dots = dots;
      fillAfter(v, beat.index + 1, was - now); // a rest for the time it gave up
    } else {
      let need = now - was;
      const after = v.beats.slice(beat.index + 1), free = after.reduce((t, b) => t + ticksOf(b.duration, b.dots), 0);
      const total = v.beats.reduce((t, b) => t + ticksOf(b.duration, b.dots), 0), room = Math.max(0, bar.masterBar.calculateDuration() - total);
      if (need > free + room + 1) { toast('Not enough room in this bar for that length. Shorten a later note first, or move the bar line.'); return false; }
      beat.duration = dur; beat.dots = dots;
      for (const b of after) {
        if (need <= 1) break;
        const t = ticksOf(b.duration, b.dots);
        if (t <= need + 1) { v.beats.splice(v.beats.indexOf(b), 1); need -= t; continue; }
        // part of this one is left: it starts later and keeps the rest of its length (as tied pieces if needed)
        const rest = t - need, left = piecesFor(rest); need = 0;
        v.beats.forEach((x, i) => { x.index = i; });
        b.duration = left[0][0]; b.dots = left[0][1];
        if (left.length > 1) fillAfter(v, b.index + 1, rest - ticksOf(left[0][0], left[0][1]), b.notes.length ? b : null);
      }
    }
    v.beats.forEach((x, i) => { x.index = i; });
    fixTies(v);
    map = before.map(b => v.beats.indexOf(b));
  }, f => { if (!map || map[f.beat] == null) return; if (map[f.beat] < 0) return false; f.beat = map[f.beat]; });
}
function editLength(dur) { const b = selBeat(); if (b) setLength(dur, b.dots); }
function editDot() { const b = selBeat(); if (b) setLength(b.duration, b.dots ? 0 : 1); }
function editAdd(after) {
  const k = S.nsel; S.nselTo = null; // beats move: the run starts over
  editScore(beat => {
    const v = beat.voice, idx = beat.index + (after ? 1 : 0), nb = new alphaTab.model.Beat();
    nb.duration = beat.duration; nb.dots = beat.dots;
    insertBeatAt(v, idx, nb);
    const note = selNote(beat);
    const n = newNote(nb, note ? note.realValue : refPitch(beat));
    k.beat = idx; k.pitch = n ? n.realValue : null;
  }, f => { if (f.beat >= k.beat) f.beat++; }); // labels from the new note on move one along
}
/* Delete: a note becomes a rest (the bar keeps its length); Delete on a rest takes it out of the bar. */
function editDelete() {
  const k = S.nsel; S.nselTo = null; // beats move: the run starts over
  const beat = selBeat(); if (!beat) return;
  const note = selNote(beat);
  if (note) {
    const gone = new Set(S.song.fingers.filter(f => f.track === k.track && beatOf(f) === beat && noteOf(beat, f) === note));
    editScore(b => { b.removeNote(selNote(b)); k.pitch = b.notes[0]?.realValue ?? null; }, f => !gone.has(f));
    return;
  }
  if (beat.voice.beats.length <= 1) { toast('A bar needs at least one beat: this rest stays.'); return; }
  const j = beat.index;
  editScore(b => {
    const v = b.voice; v.beats.splice(j, 1); v.beats.forEach((x, i) => { x.index = i; });
    k.beat = Math.max(0, Math.min(j, v.beats.length - 1)); k.pitch = v.beats[k.beat].notes[0]?.realValue ?? null;
  }, f => { if (f.beat === j) return false; if (f.beat > j) f.beat--; });
}
function editUndo(redo = false) {
  const rec = S.song;
  const from = redo ? EditHist.redo : EditHist.undo, to = redo ? EditHist.undo : EditHist.redo;
  if (EditHist.songId !== rec?.id || !from.length) { toast(redo ? 'Nothing to redo' : 'Nothing to undo'); return; }
  const st = from.pop();
  to.push(editSnap(rec));
  editRestoreSnap(rec, st);
  saveSong(); reloadScore(rec.file); renderSelection();
}
async function editRestoreOriginal() {
  const rec = S.song; if (!rec?.fileOrig) return;
  if (!await confirmBox('Go back to the original file?', 'All note changes are undone and the score is read again from the file you opened. Labels, bar notes and the recording stay.', 'Go back')) return;
  if (EditHist.songId !== rec.id) Object.assign(EditHist, { songId: rec.id, undo: [], redo: [] });
  EditHist.undo.push(editSnap(rec)); EditHist.redo = [];
  rec.file = rec.fileOrig; delete rec.fileOrig; delete rec.pitched; delete rec.look; delete rec.keep; S.nsel = null;
  saveSong(); reloadScore(rec.file); renderSelection();
  toast('Back to the original file. Ctrl+Z brings your changes back.');
}

/* ---- marks: dynamics, hairpins, slurs, bowing, articulations, words. They go into the score like the file's own
   marks (drawn on the staff, and dynamics change the playback volume). ---- */
const DYNS = [['pp', 1], ['p', 2], ['mp', 3], ['mf', 4], ['f', 5], ['ff', 6]]; // alphaTab DynamicValue
/* The picked run: from the picked note to the one Shift+clicked (either way, also into other bars), else that note. */
function selRun(beat) {
  const to = S.nselTo && selBeat(S.nselTo); if (!to || to === beat) return [beat];
  const fwd = [beat]; for (let b = beat.nextBeat; b && fwd.length < 500; b = b.nextBeat) { fwd.push(b); if (b === to) return fwd; }
  const back = [beat]; for (let b = beat.previousBeat; b && back.length < 500; b = b.previousBeat) { back.unshift(b); if (b === to) return back; }
  return [beat];
}
/* A dynamic from this note on, up to the next one written (pressing the one written here takes it off again). */
function editDynamic(v) {
  editScore(beat => {
    const prev = beat.previousBeat ? beat.previousBeat.dynamics : null, old = beat.dynamics;
    const nv = old === v && prev != null && prev !== v ? prev : v;
    if (nv === old && !!beat.showDynamics === (prev == null || nv !== prev)) return false; // nothing would change
    let b = beat;
    for (; b; b = b.nextBeat) { if (b !== beat && b.dynamics !== old) break; b.dynamics = nv; for (const n of b.notes) n.dynamics = nv; }
    beat.showDynamics = prev == null || nv !== prev;
    if (b) b.showDynamics = b.dynamics !== nv; // the next one written: still a change?
  });
}
/* Crescendo / diminuendo hairpin over the picked run (again on the same run: off). */
function editHairpin(type) {
  const CT = alphaTab.model.CrescendoType;
  editScore(beat => { const run = selRun(beat), off = run.every(b => b.crescendo === type); for (const b of run) b.crescendo = off ? CT.None : type; });
}
/* Bowing: 拉 down-bow ⊓ or 推 up-bow V on the picked note(s). */
function editBow(stroke) {
  const PS = alphaTab.model.PickStroke;
  editScore(beat => { const run = selRun(beat).filter(b => b.notes.length), off = run.every(b => b.pickStroke === stroke); for (const b of run) b.pickStroke = off ? PS.None : stroke; });
}
/* Slur from the picked note to the Shift+clicked one; on a slurred note, Slur takes its slur off. */
function editSlur() {
  editScore(beat => {
    const note = selNote(beat); if (!note) { toast('Pick a note first (this is a rest).'); return false; }
    const unlink = o => { const d = o.slurDestination; o.slurDestination = null; if (d) { d.slurOrigin = null; d.isSlurDestination = false; } };
    if (!S.nselTo || selBeat(S.nselTo) === beat) {
      if (note.slurDestination) { unlink(note); return; }
      if (note.slurOrigin) { unlink(note.slurOrigin); return; }
      toast('Shift+click the last note of the slur, then press Slur.'); return false;
    }
    const run = selRun(beat).filter(b => b.notes.length);
    if (run.length < 2) { toast('A slur needs at least two notes: Shift+click the last one.'); return false; }
    const top = b => b === beat ? note : b.notes.reduce((a, n) => n.realValue > a.realValue ? n : a);
    const a = top(run[0]), d = top(run[run.length - 1]);
    if (a.slurDestination) unlink(a);
    if (d.slurOrigin) unlink(d.slurOrigin);
    a.slurDestination = d; d.slurOrigin = a; d.isSlurDestination = true;
  });
}
/* Staccato, accent, tenuto, vibrato on the picked note (or every note of the run); again: off. */
function editNoteMark(has, set) {
  editScore(beat => {
    const run = selRun(beat), notes = run.length > 1 ? run.flatMap(b => b.notes) : [selNote(beat)].filter(Boolean);
    if (!notes.length) { toast('Pick a note first (this is a rest).'); return false; }
    const off = notes.every(has); notes.forEach(n => set(n, !off));
  });
}
const AT = () => alphaTab.model.AccentuationType;
const editStaccato = () => editNoteMark(n => n.isStaccato, (n, on) => { n.isStaccato = on; });
const editAccent = () => editNoteMark(n => n.accentuated === AT().Normal, (n, on) => { n.accentuated = on ? AT().Normal : AT().None; });
const editTenuto = () => editNoteMark(n => n.accentuated === AT().Tenuto, (n, on) => { n.accentuated = on ? AT().Tenuto : AT().None; });
const editVibrato = () => editNoteMark(n => n.vibrato > 0, (n, on) => { n.vibrato = on ? alphaTab.model.VibratoType.Slight : alphaTab.model.VibratoType.None; });
/* A fermata over the picked beat. */
function editFermata() {
  editScore(beat => {
    const mb = beat.voice.bar.masterBar, at = beat.playbackStart;
    if (mb.fermata?.has(at)) { mb.fermata.delete(at); return; }
    const f = new alphaTab.model.Fermata(); f.type = alphaTab.model.FermataType.Medium;
    mb.addFermata(at, f);
  });
}
/* A slide from the picked note into the next note (a shift on erhu). */
function editSlide() {
  editScore(beat => {
    const note = selNote(beat); if (!note) { toast('Pick a note first (this is a rest).'); return false; }
    const SO = alphaTab.model.SlideOutType;
    if (note.slideOutType) { if (note.slideTarget) note.slideTarget.slideOrigin = null; note.slideTarget = null; note.slideOutType = SO.None; return; }
    const t = beat.nextBeat?.notes.reduce((a, n) => !a || Math.abs(n.realValue - note.realValue) < Math.abs(a.realValue - note.realValue) ? n : a, null);
    if (!t) { toast('A slide needs a note right after it.'); return false; }
    note.slideOutType = SO.Shift; note.slideTarget = t; t.slideOrigin = note;
  });
}
/* Words over the staff at the picked note (回忆地, rit., a tempo ...). */
async function editWords() {
  const beat = selBeat(); if (!beat) return;
  const v = await askText({ title: 'Words over the staff', label: 'For example 回忆地, rit. or a tempo', value: beat.text || '', okText: 'Save', deleteText: beat.text ? 'Remove' : null });
  if (v == null) return;
  editScore(b => { const t = v === '\u0000delete' ? '' : v.trim(); if ((b.text || '') === t) return false; b.text = t || null; });
}

/* ---- edit mode ---- */
function setEditMode(on) {
  if (on && (S.kind !== 'tab' || !S.score)) return;
  if (on && S.score.tracks[S.trackIdx]?.staves[0]?.isPercussion) { toast('Drum parts can’t be edited here. Pick another part first.'); return; }
  if (on && S.fmode) setFingerMode(false);
  if (on && Ink.on) setDrawMode(false);
  S.emode = on; S.nsel = null; S.nselTo = null;
  if (on && S.sel) S.sel = null; // a bar picked before is not part of editing (the loop stays)
  document.body.classList.toggle('edit-mode', on);
  $('#btnEdit').classList.toggle('on', on);
  drawOverlay(); renderSelection();
}
function editClick(e) {
  if (!S.emode || e.button !== 0 || e.target.closest('.note-pal')) return;
  e.preventDefault(); e.stopPropagation();
  const bl = S.api.boundsLookup; if (!bl) return;
  const r = $('#at').getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  const beat = beatAtPos(bl, x, y);
  if (!beat || beat.voice.bar.staff.track.index !== S.trackIdx) { S.nsel = null; drawOverlay(); return; }
  const note = beat.notes.length ? bl.getNoteAtPos(beat, x, y) || beat.notes[0] : null;
  const k = S.nsel, v = beat.voice;
  if (e.shiftKey && k && k.staff === v.bar.staff.index && k.voice === v.index) { // the end of a run, for slurs and hairpins
    S.nselTo = { track: k.track, staff: k.staff, bar: v.bar.index, voice: v.index, beat: beat.index };
    drawOverlay(); return;
  }
  selectBeat(beat, note);
  drawOverlay();
}
/* Scroll so the palette and the picked note are on screen with some room around them (not hidden under the bottom bar). */
function keepInView(pal, ring) {
  const sc = $('#sheetScroll'), v = sc.getBoundingClientRect(), p = pal.getBoundingClientRect(), r = ring.getBoundingClientRect();
  const top = Math.min(p.top, r.top), bottom = Math.max(p.bottom, r.bottom), m = 60;
  if (bottom > v.bottom - m) sc.scrollTop += bottom - (v.bottom - m) + v.height * 0.25;
  else if (top < v.top + m) sc.scrollTop -= (v.top + m) - top + v.height * 0.25;
}
/* After typing a note, go on to the next one (into the next bar too), like typing fingering labels. */
function editNext() {
  const nb = selBeat()?.nextBeat; if (!nb) return;
  selectBeat(nb, nb.notes[0] || null); S.nselScroll = S.nselScrollAfterDraw = true; drawOverlay();
}
/* Keys while a note is picked: digits like the palette, ← → to the next note, Del, Esc. */
function editKey(e) {
  if (!S.emode || !S.nsel || e.ctrlKey || e.metaKey || e.altKey) return false;
  const k = e.key;
  if (/^[1-7]$/.test(k)) { if (editDegree(+k - 1)) editNext(); return true; } // out of range: stay on it
  if (k === '0') { if (selNote()) editDelete(); editNext(); return true; }
  if (k === 'Delete' || k === 'Backspace') { editDelete(); return true; }
  if (k === 'ArrowLeft' || k === 'ArrowRight') {
    const b = selBeat(); const nb = k === 'ArrowLeft' ? b?.previousBeat : b?.nextBeat;
    if (nb) { selectBeat(nb, nb.notes[0] || null); S.nselScroll = true; drawOverlay(); }
    return true;
  }
  if (k === 'ArrowUp' || k === 'ArrowDown') { editShift(k === 'ArrowUp' ? 12 : -12); return true; }
  if (k === 'Escape') { if (S.nselTo) S.nselTo = null; else S.nsel = null; drawOverlay(); return true; }
  return false;
}
/* The ring around the picked note and the palette right above it (drawn with the rest of the overlay). */
function drawNotePalette(ov) {
  const beat = selBeat(); if (!S.emode || !beat) return;
  const bl = S.api.boundsLookup, note = selNote(beat);
  const b = note ? noteBounds(beat, note) : bl.findBeat(beat)?.visualBounds; if (!b) return;
  const ring = h('div', { class: 'fing-ring' }); placeRing(ring, b, 4); ov.append(ring);
  const run = selRun(beat);
  if (run.length > 1) for (const rb of run) { const vb = bl.findBeat(rb)?.visualBounds; if (vb && rb !== beat) { const r = h('div', { class: 'fing-ring run' }); placeRing(r, vb, 1); ov.append(r); } }
  const k = S.nsel, jp = jianpuMode() !== 'off', t = tonicAt(k.bar);
  const cur = note ? degreeOf(note.realValue, k.bar) : null;
  const btn = (label, title, fn, on = false, cls = '') => {
    const el = h('button', { class: 'np-k' + (on ? ' on' : '') + (cls ? ' ' + cls : ''), title, type: 'button' }, ...[label].flat());
    el.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); });
    el.addEventListener('click', e => { e.stopPropagation(); fn(); });
    return el;
  };
  const degLabel = d => jp ? String(d + 1) : LETTERS[(t + SCALE_STEPS[d]) % 12];
  const pal = h('div', { class: 'note-pal' },
    h('div', { class: 'np-row' }, h('span', { class: 'np-cap' }, note ? 'Note' : 'Rest →'),
      ...SCALE_STEPS.map((_, d) => btn(degLabel(d), note ? `Change it to ${degLabel(d)} (${d + 1})` : `Put a ${degLabel(d)} here (${d + 1})`, () => editDegree(d), cur?.d === d && !cur.acc)),
      btn(jp ? '0' : 'rest', note ? 'Make it a rest (0)' : 'It is a rest', () => { if (note) editDelete(); }, !note)),
    h('div', { class: 'np-row' },
      btn('·↑', 'An octave higher (↑)', () => editShift(12)), btn('·↓', 'An octave lower (↓)', () => editShift(-12)),
      btn('♯', 'A semitone higher, written as a sharp', () => editShift(1, 1), cur?.acc === 1), btn('♭', 'A semitone lower, written as a flat', () => editShift(-1, -1)),
      h('span', { class: 'np-gap' }), h('span', { class: 'np-cap' }, 'Length'),
      ...LENGTHS.map(([d, sym, frac, name]) => btn([sym, h('small', {}, frac)], name, () => editLength(d), beat.duration === d, 'np-len')),
      btn('·', 'Dotted (half as long again)', editDot, beat.dots > 0),
      btn('⌒', note?.isTieDestination ? 'Tied to the note before (held, not played again): click to untie' : 'Tie it to the same note right before (held, not played again)', editTie, !!note?.isTieDestination)),
    h('div', { class: 'np-row' }, h('span', { class: 'np-cap' }, run.length > 1 ? `Marks · ${run.length} notes` : 'Marks'),
      ...DYNS.map(([name, v]) => btn(name, `Dynamic ${name} from here on (again: off)`, () => editDynamic(v), beat.dynamics === v && !!beat.showDynamics, 'np-dyn')),
      h('span', { class: 'np-gap' }),
      btn('cresc', 'Crescendo hairpin over the picked notes (Shift+click the last one first)', () => editHairpin(alphaTab.model.CrescendoType.Crescendo), beat.crescendo === alphaTab.model.CrescendoType.Crescendo),
      btn('dim', 'Diminuendo hairpin over the picked notes (Shift+click the last one first)', () => editHairpin(alphaTab.model.CrescendoType.Decrescendo), beat.crescendo === alphaTab.model.CrescendoType.Decrescendo),
      btn('⌒ Slur', note?.slurDestination || note?.slurOrigin ? 'Take the slur off this note' : 'Slur to the note you Shift+click', editSlur, !!(note?.slurDestination || note?.slurOrigin))),
    h('div', { class: 'np-row' },
      btn('拉 ⊓', '拉 down-bow', () => editBow(alphaTab.model.PickStroke.Down), beat.pickStroke === alphaTab.model.PickStroke.Down),
      btn('推 V', '推 up-bow', () => editBow(alphaTab.model.PickStroke.Up), beat.pickStroke === alphaTab.model.PickStroke.Up),
      h('span', { class: 'np-gap' }),
      btn('stacc.', 'Staccato', editStaccato, !!note?.isStaccato),
      btn('>', 'Accent', editAccent, note?.accentuated === alphaTab.model.AccentuationType.Normal),
      btn('ten.', 'Tenuto', editTenuto, note?.accentuated === alphaTab.model.AccentuationType.Tenuto),
      btn('vib.', 'Vibrato', editVibrato, note?.vibrato > 0),
      btn('slide', 'Slide into the next note (a shift)', editSlide, !!note?.slideOutType),
      btn('ferm.', 'Fermata over this note', editFermata, !!beat.voice.bar.masterBar.fermata?.has(beat.playbackStart)),
      btn('Words…', beat.text ? `Words here: ${beat.text}` : 'Words over the staff here (回忆地, rit. …)', editWords, !!beat.text)),
    h('div', { class: 'np-row' },
      btn('+ Before', 'Add a note before this one (the bar gets longer)', () => editAdd(false)),
      btn('+ After', 'Add a note after this one (the bar gets longer)', () => editAdd(true)),
      btn('+ Chord', 'Add a note on the same beat, a third above (then pick the note you want)', editChord),
      btn(note ? 'Delete' : 'Remove rest', note ? 'Turn it into a rest; the bar keeps its length (Del)' : 'Take this rest out of the bar (Del)', editDelete, false, 'np-del'),
      h('span', { class: 'np-gap' }),
      btn('▶ Bar', 'Play just this bar', playEditBar),
      btn('↶', 'Undo (Ctrl+Z)', () => editUndo()), btn('✕', 'Close (Esc)', () => { S.nsel = null; drawOverlay(); })));
  pal.append(h('div', { class: 'np-hint' }, 'Keys: 1–7 the note, then on to the next · 0 rest · ← → move · ↑ ↓ octave · Del · Esc · Shift+click picks a run for slurs and hairpins'));
  // a bar that no longer adds up to its time signature says so (in beats of the time signature)
  const mb = beat.voice.bar.masterBar, want = mb.calculateDuration(), have = beat.voice.beats.reduce((t, x) => t + (x.playbackDuration || 0), 0);
  if (want > 0 && Math.abs(have - want) > 1) {
    const unit = 3840 / mb.timeSignatureDenominator, fmt = v => String(Math.round(v / unit * 100) / 100).replace('.5', '½').replace(/^0½$/, '½');
    pal.append(h('div', { class: 'np-warn' }, `Bar ${k.bar + 1} has ${fmt(have)} beats; ${mb.timeSignatureNumerator}/${mb.timeSignatureDenominator} needs ${mb.timeSignatureNumerator}. ` + (have > want ? 'Shorten or delete a note.' : 'Lengthen a note or add one.')));
  }
  // above the note, or below it near the top of the page; kept inside the sheet's width
  const host = $('#at'), W = host.clientWidth;
  ov.append(pal);
  const pw = pal.offsetWidth, ph = pal.offsetHeight;
  const x = clamp(b.x + b.w / 2 - pw / 2, 4, Math.max(4, W - pw - 4));
  const above = b.y - ph - 12;
  pal.style.left = x + 'px';
  pal.style.top = (above > 4 ? above : b.y + b.h + 12) + 'px';
  pal.classList.toggle('below', !(above > 4));
  if (S.nselScroll) { S.nselScroll = false; keepInView(pal, ring); } // typing or arrows ran on past the screen
}
