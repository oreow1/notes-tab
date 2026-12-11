/* notes-tab: the edit bar's Bars & key tab: the key (1 = ?), the time signature, adding and deleting bars, repeats,
   1st / 2nd endings and sections. Every change goes into the score like a note edit (editScore: saved, undoable).
   Bar numbers that labels, bar notes, sections, highlights and the loop point at move along when bars are added
   or deleted.
   Plain script (no build step); shares the page's globals with the other files, see core.js. */
'use strict';

/* Keys by their place in the circle of fifths (alphaTab's key signature): the name of 1 in jianpu. */
const KEY_NAMES = [['C', 0], ['G', 1], ['D', 2], ['A', 3], ['E', 4], ['B', 5], ['F♯', 6], ['F', -1], ['B♭', -2], ['E♭', -3], ['A♭', -4], ['D♭', -5], ['G♭', -6]];
const keyName = f => KEY_NAMES.find(k => k[1] === f)?.[0] ?? '?';
const tonicOf = fifths => ((fifths * 7) % 12 + 12) % 12;
const allStaves = score => score.tracks.flatMap(t => t.staves);

/* The bars from `from` up to the next change of what get(bar) gives (the run of bars a key or time change covers). */
function runOfSame(score, from, get) {
  const old = get(from); let to = from;
  while (to + 1 < score.masterBars.length && get(to + 1) === old) to++;
  return [from, to];
}

/* 1 = key from the picked bar (or the whole song). keepNumbers: the jianpu numbers stay and the notes move with the
   key (the staff follows the jianpu); else the notes stay and only the key signature changes. */
function editKeyChange(fifths, keepNumbers, whole) {
  const k = S.nsel; if (!k) return;
  editScore(() => {
    const sc = S.score, from = whole ? 0 : k.bar;
    const [a, b] = whole ? [0, sc.masterBars.length - 1] : runOfSame(sc, from, i => sc.masterBars[i].keySignature);
    const old = sc.masterBars[from].keySignature;
    if (old === fifths) return false;
    let delta = ((tonicOf(fifths) - tonicOf(old)) % 12 + 12) % 12; if (delta > 6) delta -= 12;
    const moved = [];
    for (const st of allStaves(sc)) for (let i = a; i <= b; i++) {
      const bar = st.bars[i]; if (!bar) continue;
      bar.keySignature = fifths; bar.keySignatureType = 0; // major: jianpu's 1 is do
      if (!keepNumbers || st.isPercussion) continue;
      for (const v of bar.voices) for (const bt of v.beats) for (const n of [...bt.notes, ...(bt.graceNotes || [])]) moved.push([n, n.realValue]);
    }
    for (const [n, m] of moved) pitchOne(n, m + delta, 0);
    // labels of parts without strings point at their note by pitch: they move with it
    if (keepNumbers && delta) for (const f of S.song.fingers) if (f.pitch != null && f.bar >= a && f.bar <= b) f.pitch += delta;
  });
  toast(`1 = ${keyName(fifths)}${whole ? ' for the whole song' : ` from bar ${k.bar + 1}`}` + (keepNumbers ? ' · the jianpu numbers stay, the notes moved' : ' · the notes stay, the numbers changed'));
}
/* Time signature from the picked bar on (until the next change). The notes stay; a bar that no longer adds up says so. */
function editTimeChange(text) {
  const m = /^\s*(\d{1,2})\s*\/\s*(1|2|4|8|16|32)\s*$/.exec(text || '');
  if (!m) { toast('Type a time signature like 3/4 or 6/8.', true); return; }
  const k = S.nsel; if (!k) return;
  const num = +m[1], den = +m[2];
  editScore(() => {
    const sc = S.score, [a, b] = runOfSame(sc, k.bar, i => sc.masterBars[i].timeSignatureNumerator + '/' + sc.masterBars[i].timeSignatureDenominator);
    const mb = sc.masterBars[k.bar];
    if (mb.timeSignatureNumerator === num && mb.timeSignatureDenominator === den) return false;
    for (let i = a; i <= b; i++) { const x = sc.masterBars[i]; x.timeSignatureNumerator = num; x.timeSignatureDenominator = den; x.timeSignatureCommon = false; }
  });
}

/* ---- adding and deleting bars ---- */
function relinkBars(score) {
  score.masterBars.forEach((m, i) => { m.index = i; m.score = score; m.previousMasterBar = score.masterBars[i - 1] || null; m.nextMasterBar = score.masterBars[i + 1] || null; });
  for (const st of allStaves(score)) st.bars.forEach((b, i) => { b.index = i; b.staff = st; b.previousBar = st.bars[i - 1] || null; b.nextBar = st.bars[i + 1] || null; });
}
/* Bar numbers the song's own data points at (labels, bar notes, sections, highlights, the loop, the file's own bar
   numbers) follow an added (+1) or deleted (-1) bar at `at`. A deleted bar's labels and bar note go with it. */
function shiftBarRefs(rec, at, d) {
  const mv = i => i >= at + (d < 0 ? 1 : 0) ? i + d : i;
  if (d < 0) { rec.fingers = rec.fingers.filter(f => f.bar !== at); rec.notes = rec.notes.filter(n => n.bar !== at); }
  for (const f of rec.fingers) f.bar = mv(f.bar);
  for (const n of rec.notes) n.bar = mv(n.bar);
  const hl = {}; for (const [i, c] of Object.entries(rec.highlights || {})) { if (d < 0 && +i === at) continue; hl[mv(+i)] = c; } rec.highlights = hl;
  const range = r => { if (!r) return r; let s = r.start, e = r.end; if (d > 0) { if (s >= at) s++; if (e >= at) e++; } else { if (s > at) s--; if (e >= at) e--; } return e < s ? null : { ...r, start: s, end: e }; };
  rec.sections = rec.sections.map(range).filter(Boolean);
  if (rec.prefs?.loopRange) rec.prefs.loopRange = range(rec.prefs.loopRange);
  if (rec.look) for (const a of [rec.look.nums, rec.look.texts]) if (Array.isArray(a)) { if (d > 0) a.splice(at, 0, null); else a.splice(at, 1); }
  S.sel = null;
}
/* A new empty bar (rests) before or after the picked one, with its key, time and clef. */
function editAddBar(after) {
  const k = S.nsel; if (!k) return;
  const at = k.bar + (after ? 1 : 0);
  editScore(() => {
    const sc = S.score, ref = sc.masterBars[k.bar], M = alphaTab.model;
    const mb = new M.MasterBar();
    mb.timeSignatureNumerator = ref.timeSignatureNumerator; mb.timeSignatureDenominator = ref.timeSignatureDenominator; mb.timeSignatureCommon = ref.timeSignatureCommon;
    sc.masterBars.splice(at, 0, mb);
    for (const st of allStaves(sc)) {
      const rb = st.bars[k.bar], bar = new M.Bar();
      bar.clef = rb.clef; bar.clefOttava = rb.clefOttava; bar.keySignature = rb.keySignature; bar.keySignatureType = rb.keySignatureType;
      const nv = Math.max(1, rb.voices.length);
      for (let vi = 0; vi < nv; vi++) {
        const v = new M.Voice(); bar.addVoice(v);
        if (vi === 0) for (const [dur, dots] of piecesFor(ticksOf(ref.timeSignatureDenominator, 0) * ref.timeSignatureNumerator)) { const b = new M.Beat(); b.duration = dur; b.dots = dots; v.addBeat(b); }
        else { const b = new M.Beat(); b.isEmpty = true; b.duration = 4; v.addBeat(b); }
      }
      st.bars.splice(at, 0, bar);
    }
    relinkBars(sc);
    shiftBarRefs(S.song, at, 1);
    k.bar = at; k.beat = 0; k.voice = 0; k.pitch = null;
  });
  warnSync();
}
function editDeleteBar() {
  const k = S.nsel; if (!k) return;
  if (S.score.masterBars.length <= 1) { toast('A song needs at least one bar.'); return; }
  const at = k.bar;
  editScore(() => {
    const sc = S.score;
    sc.masterBars.splice(at, 1);
    for (const st of allStaves(sc)) st.bars.splice(at, 1);
    relinkBars(sc);
    shiftBarRefs(S.song, at, -1);
    k.bar = Math.min(at, sc.masterBars.length - 1); k.beat = 0; k.voice = 0;
    const b = sc.tracks[k.track].staves[k.staff].bars[k.bar].voices[0].beats[0]; k.pitch = b?.notes[0]?.realValue ?? null;
  });
  warnSync();
}
function warnSync() {
  const rec = S.song;
  if (rec.recordings?.length || rec.audioName) toast('Bars changed: if a recording is lined up with this song, check its sync (Sound ▾).');
}

/* ---- repeats, endings, sections ---- */
function editRepeatStart() {
  editScore(() => { const mb = S.score.masterBars[S.nsel.bar]; mb.isRepeatStart = !mb.isRepeatStart; });
}
function editRepeatEnd(times) {
  editScore(() => { const mb = S.score.masterBars[S.nsel.bar]; if (mb.repeatCount === times) return false; mb.repeatCount = times; });
}
function editEnding(n) {
  editScore(() => { const mb = S.score.masterBars[S.nsel.bar]; mb.alternateEndings ^= 1 << (n - 1); });
}
/* Name the picked bars (from the picked note to a Shift+clicked one) as a practice section, as from the bar toolbar. */
function editSection() {
  const k = S.nsel; if (!k) return;
  const to = S.nselTo ? S.nselTo.bar : k.bar;
  S.sel = { start: Math.min(k.bar, to), end: Math.max(k.bar, to) };
  addSection().finally(() => { S.sel = null; drawOverlay(); });
}

function renderBarsTab(body, hint, beat) {
  const k = S.nsel;
  if (!beat) { body.append(h('span', { class: 'muted small' }, 'Click a note in a bar to change that bar, its key or its time.')); hint.textContent = 'Tab switches between Notes, Fingering, Marks and Bars & key · E or Esc closes'; return; }
  const mb = S.score.masterBars[k.bar];
  const keySel = h('select', { title: 'Jianpu 1 = this key' }, ...KEY_NAMES.map(([n, f]) => { const o = h('option', { value: f }, `1 = ${n}`); if (f === mb.keySignature) o.selected = true; return o; }));
  const keep = h('input', { type: 'checkbox' }); keep.checked = Prefs.get('keyKeepNumbers', true);
  keep.addEventListener('change', () => Prefs.set('keyKeepNumbers', keep.checked));
  const whole = h('input', { type: 'checkbox' }); whole.checked = k.bar === 0;
  const time = h('input', { type: 'text', value: `${mb.timeSignatureNumerator}/${mb.timeSignatureDenominator}`, title: 'Time signature from this bar on, e.g. 3/4' });
  time.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); editTimeChange(time.value); } });
  const times = h('select', { title: 'How many times it is played' }, ...[2, 3, 4].map(n => { const o = h('option', { value: n }, `×${n}`); if (mb.repeatCount === n) o.selected = true; return o; }));
  times.addEventListener('change', () => { if (mb.repeatCount) editRepeatEnd(+times.value); });
  for (const el of [keySel, times]) el.addEventListener('keydown', e => e.stopPropagation());
  body.append(
    npCap(`Bar ${k.bar + 1}`),
    keySel,
    npBtn('Set key', 'Make this key 1 from this bar on (to the next key change), or for the whole song', () => editKeyChange(+keySel.value, keep.checked, whole.checked)),
    h('label', { title: 'On: the jianpu numbers stay and the notes move with the key (the staff follows the jianpu). Off: the notes stay and the numbers change.' }, keep, 'keep numbers'),
    h('label', {}, whole, 'whole song'),
    npSep(), npCap('Time'), time, npBtn('Set', 'Use this time signature from this bar on (Enter)', () => editTimeChange(time.value)),
    npSep(),
    npBtn('+ Bar before', 'Add an empty bar before this one', () => editAddBar(false)),
    npBtn('+ Bar after', 'Add an empty bar after this one', () => editAddBar(true)),
    npBtn('Delete bar', 'Delete this bar with its notes, labels and bar note', editDeleteBar, false, 'np-del'),
    npSep(),
    npBtn('𝄆 Start', 'Repeat from here', editRepeatStart, mb.isRepeatStart),
    npBtn('End 𝄇', 'Repeat back from the end of this bar', () => editRepeatEnd(mb.repeatCount ? 0 : +times.value), mb.repeatCount > 0),
    times,
    npBtn('1.', '1st ending: played the first time only', () => editEnding(1), !!(mb.alternateEndings & 1)),
    npBtn('2.', '2nd ending: played the second time', () => editEnding(2), !!(mb.alternateEndings & 2)),
    npSep(),
    npBtn('Section…', 'Name these bars as a practice section (Shift+click a note in a later bar first for several bars)', editSection));
  hint.textContent = `1 = ${keyName(mb.keySignature)}, ${mb.timeSignatureNumerator}/${mb.timeSignatureDenominator} here · Set key: from this bar to the next key change · ← → move · Tab: next tab`;
}
