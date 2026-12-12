/* notes-tab: jianpu first. alphaTab's jianpu line draws the numbers, their lengths and octave dots, ties and
   dynamics, but not slurs, bowing or most articulations. This draws them over the jianpu line, stacked above the
   numbers (finger labels on top):
       一   三        finger labels (fingering.js)
       ⊓    V        bowing 拉 / 推, fermata: one row over the line's top band (bar number, words, tempo)
      ⌒‿‿‿⌒          slurs, right over the numbers; staccato ▾, accent >, tenuto –
       3  5  3  2    the numbers (alphaTab)
   With 'Jianpu only' everything is drawn here; with a jianpu line added under the staff, the staff above already
   shows bowing and articulations, so only the slurs are drawn on the jianpu line.
   Plain script (no build step); shares the page's globals with the other files, see core.js. */
'use strict';

const JP_ROW = 12; // the bowing row's height (at scale 1)

/* 'only', 'add', or null when there's no jianpu line to mark. */
function jpMarksMode() {
  if (S.kind !== 'tab' || !S.score) return null;
  const jp = jianpuMode(); if (jp === 'off') return null;
  const st = S.score.tracks[S.trackIdx]?.staves[0];
  return !st || st.isPercussion ? null : jp;
}
function* jpBeats() {
  for (const st of S.score.tracks[S.trackIdx]?.staves || []) for (const bar of st.bars) for (const v of bar.voices) for (const b of v.beats) yield b;
}
const jpFermata = b => b.fermata || (b.voice.index === 0 && b.voice.bar.masterBar.fermata?.get(b.playbackStart)) || null;
/* Room above each line for the bowing row. */
function jpRowSpace() {
  if (jpMarksMode() !== 'only') return 0;
  for (const b of jpBeats()) if (b.pickStroke || jpFermata(b)) return JP_ROW + 3;
  return 0;
}

/* The beat's bounds on the jianpu line (the lowest line of its staff when the staff is shown too). */
function jpBeatBounds(beat) {
  const bl = S.api.boundsLookup;
  const all = bl.findBeats ? bl.findBeats(beat) : [bl.findBeat(beat)];
  let best = null;
  for (const bb of all || []) if (bb && (!best || bb.visualBounds.y > best.visualBounds.y)) best = bb;
  return best;
}
/* Where the beat's number is: its centre and its top, raised over an octave dot above it. */
function jpNumber(beat, bb = jpBeatBounds(beat)) {
  if (!bb) return null;
  const sc = S.api.settings.display.scale;
  let top = Infinity, x = null;
  for (const nb of bb.notes || []) { const r = nb.noteHeadBounds; if (r && r.y < top) { top = r.y; x = r.x + r.w / 2; } }
  if (x == null) { x = bb.visualBounds.x + bb.visualBounds.w / 2; top = bb.visualBounds.y + 12 * sc; }
  // a number an octave or more above the middle has dots over it
  const hi = beat.notes.length ? Math.max(...beat.notes.map(n => n.realValue)) : null;
  const base = 60 + tonicAt(beat.voice.bar.index);
  const dots = hi == null ? 0 : Math.max(0, Math.floor((hi - base) / 12));
  return { x, top: top - dots * 4 * sc, bb, sys: bb.barBounds.masterBarBounds.staffSystemBounds };
}

/* The bowing row of a line: over its top band (bar number, words, tempo), so it never runs into them, and the
   same height all along the line. */
function jpLineInfo() {
  const out = new Map(), sc = S.api.settings.display.scale;
  for (const sys of S.api.boundsLookup.staffSystems) {
    let top = Infinity;
    for (const mb of sys.bars) top = Math.min(top, mb.visualBounds.y);
    out.set(sys, { top, rowBottom: top - 2 * sc });
  }
  return out;
}
/* How far the line's labels move up to make room for the bowing row (fingering.js asks). */
function jpLabelLift() {
  return jpMarksMode() === 'only' ? jpRowSpace() * S.api.settings.display.scale : 0;
}

function jpSvg(tag, attrs) { const el = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in attrs) el.setAttribute(k, attrs[k]); return el; }
/* A slur from x1 to x2 whose ends sit at y (a filled crescent, thicker in the middle, like engraved slurs). */
function jpArc(svg, x1, x2, y, sc, openL = false, openR = false) {
  const w = x2 - x1; if (w < 2) return;
  const hgt = Math.min(9, 3.5 + w / (28 * sc)) * sc, th = 1.3 * sc, mx = (x1 + x2) / 2;
  const y1 = y + (openL ? -hgt * 0.6 : 0), y2 = y + (openR ? -hgt * 0.6 : 0);
  svg.append(jpSvg('path', { d: `M${x1} ${y1} Q${mx} ${y - 2 * hgt} ${x2} ${y2} Q${mx} ${y - 2 * hgt + 2 * th} ${x1} ${y1}Z`, class: 'jp-slur' }));
}
/* 拉 down-bow ⊓ and 推 up-bow V, centred on x with the bottom at y. */
function jpBow(svg, x, y, down, sc) {
  const w = 4.2 * sc, hh = 7.5 * sc;
  svg.append(jpSvg('path', down
    ? { d: `M${x - w} ${y} V${y - hh} H${x + w} V${y}`, class: 'jp-bow down', 'stroke-width': 1.1 * sc }
    : { d: `M${x - w} ${y - hh} L${x} ${y} L${x + w} ${y - hh}`, class: 'jp-bow', 'stroke-width': 1.1 * sc }));
}
function jpFermataGlyph(svg, x, y, sc) {
  const w = 6 * sc, hh = 6 * sc;
  svg.append(jpSvg('path', { d: `M${x - w} ${y} Q${x} ${y - 2 * hh} ${x + w} ${y} Q${x} ${y - 2 * hh + 2.4 * sc} ${x - w} ${y}Z`, class: 'jp-slur' }));
  svg.append(jpSvg('circle', { cx: x, cy: y - 1.2 * sc, r: 1.3 * sc, class: 'jp-dot' }));
}

/* Draw the marks into the sheet's overlay. */
function drawJianpuMarks(ov) {
  S.jpInfo = null;
  const mode = jpMarksMode(); if (!mode || !S.api?.boundsLookup) return;
  const host = $('#at'), sc = S.api.settings.display.scale;
  const svg = jpSvg('svg', { class: 'jp-marks', width: host.scrollWidth, height: host.scrollHeight });
  const info = S.jpInfo = jpLineInfo(), AT = alphaTab.model.AccentuationType, PS = alphaTab.model.PickStroke;
  for (const beat of jpBeats()) {
    if (beat.isRest && !jpFermata(beat)) continue;
    const num = jpNumber(beat); if (!num) continue;
    // slurs: from this note to its end, over the highest number between, split where the line breaks
    for (const n of beat.notes) {
      const end = n.slurDestination; if (!end || end === n) continue;
      let parts = [], cur = { sys: num.sys, x1: num.x, top: num.top, openL: false };
      for (let b = beat.nextBeat; b; b = b.nextBeat) {
        const nb = jpNumber(b); if (!nb) break;
        if (nb.sys !== cur.sys) { // the slur goes on to the next line
          const sb = cur.sys.visualBounds; parts.push({ ...cur, x2: sb.x + sb.w - 2 * sc, openR: true });
          cur = { sys: nb.sys, x1: nb.bb.barBounds.visualBounds.x + 2 * sc, top: nb.top, openL: true };
        }
        cur.top = Math.min(cur.top, nb.top);
        if (b === end.beat) { parts.push({ ...cur, x2: nb.x, openR: false }); break; }
      }
      for (const p of parts) jpArc(svg, p.x1 + (p.openL ? 0 : 1.5 * sc), p.x2 - (p.openR ? 0 : 1.5 * sc), p.top - 2.5 * sc, sc, p.openL, p.openR);
    }
    if (mode !== 'only') continue;
    // over the number: staccato, accent, tenuto
    let y = num.top - 2.5 * sc;
    const n0 = beat.notes[0];
    if (n0?.isStaccato) svg.append(jpSvg('path', { d: `M${num.x - 2 * sc} ${y - 4 * sc} L${num.x + 2 * sc} ${y - 4 * sc} L${num.x} ${y}Z`, class: 'jp-dot' }));
    if (n0?.accentuated === AT.Normal || n0?.accentuated === AT.Heavy) svg.append(jpSvg('path', { d: `M${num.x - 3.5 * sc} ${y - 6 * sc} L${num.x + 3.5 * sc} ${y - 3.5 * sc} L${num.x - 3.5 * sc} ${y - 1 * sc}`, class: 'jp-bow', 'stroke-width': 1.1 * sc }));
    if (n0?.accentuated === AT.Tenuto) svg.append(jpSvg('path', { d: `M${num.x - 4 * sc} ${y - 2 * sc} H${num.x + 4 * sc}`, class: 'jp-bow', 'stroke-width': 1.2 * sc }));
    // the bowing row: 拉 ⊓ / 推 V, fermata
    const li = info.get(num.sys); if (!li) continue;
    if (beat.pickStroke === PS.Down || beat.pickStroke === PS.Up) jpBow(svg, num.x, li.rowBottom, beat.pickStroke === PS.Down, sc);
    if (jpFermata(beat)) jpFermataGlyph(svg, num.x, li.rowBottom - (beat.pickStroke ? JP_ROW * sc : 0), sc);
  }
  if (svg.childNodes.length) ov.append(svg);
}

/* alphaTab draws a grace note's number beside the note it leads into, at almost full size; jianpu writes it small,
   at the top left of that note, with a small slur from it into the note (played in one bow). Each grace number on
   the jianpu line is shrunk and moved there with its octave dots, once per drawing: alphaTab draws the sheet in
   pieces as it scrolls into view, so this runs again whenever a piece is added. Several grace notes in a row sit
   side by side, the last one next to the note, the slur from the first. */
const JP_GRACE_SIZE = 0.7; // of the note's number, where there's room
function raiseGraceNumbers() {
  if (S.kind !== 'tab' || !S.score || jianpuMode() === 'off') return;
  const st = S.score.tracks[S.trackIdx]?.staves[0]; if (!st || st.isPercussion) return;
  const host = $('#at');
  const fontPx = t => +(/font:\s*([\d.]+)px/.exec(t.getAttribute('style') || '')?.[1] || 0);
  // the number on the jianpu line: a group whose text is a jianpu digit (on the staff a beat's group draws glyphs)
  const numberText = g => { const t = g?.querySelector(':scope > text'); return t && /^[0-7]$/.test(t.textContent.trim()) && fontPx(t) ? t : null; };
  for (const bar of st.bars) for (const v of bar.voices) {
    const beats = v.beats;
    for (let i = 0; i < beats.length; i++) {
      if (!beats[i].graceType) continue;
      let j = i; while (j < beats.length && beats[j].graceType) j++;
      const run = beats.slice(i, j), main = beats[j] || run[run.length - 1].nextBeat; i = j - 1;
      if (!main) continue;
      for (const mg of host.querySelectorAll(`.at-surface g.b${main.id}`)) {
        const mt = numberText(mg); if (!mt) continue;
        const svg = mg.ownerSVGElement, Fm = fontPx(mt), mx = +mt.getAttribute('x'), my = +mt.getAttribute('y');
        // the number of a beat on this line (with the staff shown too, the beat also has a group on the staff)
        const onLine = b => [...svg.querySelectorAll(`g.b${b.id}`)].map(numberText).find(t => t && Math.abs(+t.getAttribute('y') - my) < Fm);
        // the room before the note: up to the number before it on this line, else a little past where alphaTab put
        // the first grace number (the barline)
        const prevT = run[0].previousBeat && !run[0].previousBeat.graceType ? onLine(run[0].previousBeat) : null;
        const firstT = onLine(run[0]); if (!firstT) continue;
        const limit = prevT ? +prevT.getAttribute('x') + 0.62 * fontPx(prevT) + 0.2 * Fm : +firstT.getAttribute('x') - 0.15 * Fm;
        // as big as fits, with a little space before the note: 70% of the note's number, down to 55% where it's tight
        let size = JP_GRACE_SIZE, gap = 0.2 * Fm;
        const left = () => mx - gap - run.length * 0.58 * size * Fm;
        if (left() < limit) gap = 0.1 * Fm;
        while (left() < limit && size > 0.55) size -= 0.05;
        run.forEach((gbeat, q) => {
          const t = onLine(gbeat), g = t?.parentNode;
          if (!t || g.dataset.jg) return;
          const Fg = fontPx(t), s = size * Fm / Fg, gw = 0.58 * Fg * s; // a digit is about 0.56 em wide
          // side by side, the last one next to the note, its middle a little above the note's top
          const X = mx - gap - (run.length - q) * gw, Y = my - 0.5 * Fm; // left edge and middle of the small number
          const gx = +t.getAttribute('x'), gy = +t.getAttribute('y');
          g.setAttribute('transform', `translate(${X - s * gx} ${Y - s * gy}) scale(${s})`);
          g.dataset.jg = '1';
          // the slur: from under the first small number, curving down into the note's left side
          if (q === 0) {
            const x1 = X + 0.45 * gw, y1 = Y + 0.33 * Fm, x2 = mx + 0.14 * Fm, y2 = my + 0.04 * Fm;
            const cx = (x1 + x2) / 2 - 0.04 * Fm, cy = Math.max(y1, y2) + 0.3 * Fm, th = 0.065 * Fm;
            mg.append(jpSvg('path', { d: `M${x1} ${y1} Q${cx} ${cy} ${x2} ${y2} Q${cx} ${cy - 2 * th} ${x1} ${y1}Z`, fill: mt.getAttribute('fill') || 'currentColor', class: 'jp-grace-slur' }));
          }
        });
      }
    }
  }
}
