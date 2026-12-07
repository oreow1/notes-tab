/* notes-tab: drawing on the sheet (pen, highlighter, eraser) and fullscreen.
   Plain script (no build step); shares the page's globals with the other files, see core.js.

   Strokes are saved with the song (rec.drawings) and stay pinned to the music:
   - tab / MusicXML: to the bar where the stroke started; x as a fraction of that bar's width (so it follows the notes
     when the line is re-flowed), y in unscaled px from the bar's top (so it follows the zoom). Kept per track.
   - PDF: to the page; x and y as fractions of the page width.
   A stylus and a mouse draw; a finger scrolls (unless "Finger draws" is on), so a resting palm leaves no marks. */
'use strict';

const INK_COLORS = { pen: ['#dc2626', '#2563eb', '#111827', '#16a34a'], hl: ['#facc15', '#4ade80', '#f472b6', '#60a5fa'] };
const INK_WIDTHS = { pen: [1.5, 3, 5], hl: [10, 16, 24] }; // px at 100% zoom (tab) or on a 900 px wide page (PDF)
// the black pen draws in the sheet's ink colour (see .ink-pen in app.css), so its swatch shows that colour
const inkShownColor = c => c === '#111827' ? 'var(--paper-ink)' : c;
const INK_HIDE_MS = 3500; // the side bar slides away after this long without drawing or touching it
const PDF_REF_W = 900;
const Ink = {
  on: false, tool: Prefs.get('inkTool', 'pen'), pick: Prefs.get('inkPick', { pen: [0, 1], hl: [0, 1] }),
  fingerDraws: Prefs.get('inkFinger', false),
  undo: [], redo: [], songId: null,
  live: null,      // the stroke being drawn: { layer, pts (screen), el, s }
  erasing: null,   // { removed: [] } while an eraser gesture is going
  pan: null,       // a finger scrolling the sheet
  cache: [],       // strokes as drawn on screen, for the eraser: { s, layer, pts, W }
  penUntil: 0,     // a pen touched the screen recently: ignore touches (the palm) until then
  hideT: 0,
};
const SVGNS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs = {}) => { const e = document.createElementNS(SVGNS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
const r1 = v => Math.round(v * 10) / 10, r4 = v => Math.round(v * 1e4) / 1e4, r2 = v => Math.round(v * 100) / 100;
const inkShown = () => S.printOpts ? S.printOpts.ink !== false : Prefs.get('ink', true);
const isFull = () => document.body.classList.contains('sheet-only');

/* ------------------------------------------------------------------ */
/* Where strokes live on screen                                        */
/* ------------------------------------------------------------------ */
function tabBarBounds() {
  const m = new Map(), bl = S.api?.boundsLookup; if (!bl) return m;
  for (const sys of bl.staffSystems) for (const mb of sys.bars) m.set(mb.index, mb);
  return m;
}
/* The bar a stroke starting at (x, y) on the sheet belongs to: the nearest line, then the nearest bar on it. */
function tabBarAt(x, y) {
  const bl = S.api?.boundsLookup; if (!bl) return null;
  let best = null, bd = Infinity;
  for (const sys of bl.staffSystems) {
    const r = sys.realBounds, dy = y < r.y ? r.y - y : y > r.y + r.h ? y - r.y - r.h : 0;
    for (const mb of sys.bars) {
      const v = mb.realBounds, dx = x < v.x ? v.x - x : x > v.x + v.w ? x - v.x - v.w : 0;
      const d = dy * 1000 + dx;
      if (d < bd) { bd = d; best = mb; }
    }
  }
  return best;
}
const tabScale = () => S.api.settings.display.scale;
/* A saved stroke's points on screen (in the layer's own px), and its width. */
function strokeOnScreen(s, ctx) {
  if (s.page != null) {
    const W = ctx.pageW;
    return { pts: s.pts.map(([x, y, p]) => [x * W, y * W, p]), W: s.w * W / PDF_REF_W };
  }
  const mb = ctx.bars.get(s.bar); if (!mb) return null;
  const v = mb.visualBounds, sc = tabScale();
  return { pts: s.pts.map(([x, y, p]) => [v.x + x * v.w, v.y + y * sc, p]), W: s.w * sc };
}

/* ------------------------------------------------------------------ */
/* Drawing the strokes                                                 */
/* ------------------------------------------------------------------ */
const pressW = p => 0.45 + 1.1 * (p ?? 0.5); // 0.5 (mouse, finger) = the chosen width
/* A pen stroke as a filled outline whose width follows the pressure, with round ends. */
function outlineD(pts, W) {
  const f = v => v.toFixed(1);
  if (pts.length === 1) { const [x, y, p] = pts[0], r = W * pressW(p) / 2; return `M${f(x - r)} ${f(y)}a${f(r)} ${f(r)} 0 1 0 ${f(2 * r)} 0a${f(r)} ${f(r)} 0 1 0 ${f(-2 * r)} 0`; }
  const L = [], R = [], n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    let tx = b[0] - a[0], ty = b[1] - a[1]; const len = Math.hypot(tx, ty) || 1; tx /= len; ty /= len;
    const r = W * pressW(pts[i][2]) / 2;
    L.push([pts[i][0] - ty * r, pts[i][1] + tx * r]); R.push([pts[i][0] + ty * r, pts[i][1] - tx * r]);
  }
  const r0 = W * pressW(pts[0][2]) / 2, rn = W * pressW(pts[n - 1][2]) / 2;
  return `M${L.map(q => f(q[0]) + ' ' + f(q[1])).join('L')}A${f(rn)} ${f(rn)} 0 0 1 ${f(R[n - 1][0])} ${f(R[n - 1][1])}` +
    `L${R.reverse().map(q => f(q[0]) + ' ' + f(q[1])).join('L')}A${f(r0)} ${f(r0)} 0 0 1 ${f(L[0][0])} ${f(L[0][1])}Z`;
}
/* A highlighter stroke: a smooth line of even width. */
function lineD(pts) {
  const f = v => v.toFixed(1);
  if (pts.length === 1) return `M${f(pts[0][0])} ${f(pts[0][1])}l0.1 0`;
  let d = `M${f(pts[0][0])} ${f(pts[0][1])}`;
  for (let i = 1; i < pts.length - 1; i++) d += `Q${f(pts[i][0])} ${f(pts[i][1])} ${f((pts[i][0] + pts[i + 1][0]) / 2)} ${f((pts[i][1] + pts[i + 1][1]) / 2)}`;
  const l = pts[pts.length - 1]; return d + `L${f(l[0])} ${f(l[1])}`;
}
function strokeEl(tool, color, pts, W) {
  return tool === 'hl'
    ? svgEl('path', { d: lineD(pts), class: 'ink-hl', stroke: color, 'stroke-width': W.toFixed(1) })
    : svgEl('path', { d: outlineD(pts, W), class: 'ink-pen', fill: color });
}
/* The layer(s) strokes are drawn in: one over the whole tab sheet, or one per PDF page. */
function inkLayers() {
  if (S.kind === 'pdf') {
    const P = Pdf.state; if (!P.pages.length) return [];
    return P.pages.map(pg => {
      if (!pg.ink) {
        pg.ink = h('div', { class: 'ink' }); pg.ink.append(svgEl('svg', { class: 'ink-svg' }));
        pg.el.append(pg.ink); wireLayer(pg.ink, pg);
      }
      return { el: pg.ink, svg: pg.ink.firstChild, page: pg.i, pg };
    });
  }
  const at = $('#at'); if (!at || !S.score) return [];
  let ink = $('.ink', at);
  if (!ink) { ink = h('div', { class: 'ink' }); ink.append(svgEl('svg', { class: 'ink-svg' })); at.append(ink); wireLayer(ink, null); }
  return [{ el: ink, svg: ink.firstChild, page: null }];
}
/* Draw every stroke again (after alphaTab re-draws the sheet, the PDF re-lays out its pages, or strokes change). */
function drawInk() {
  if (!S.song) return;
  if (Ink.songId !== S.song.id) { Ink.songId = S.song.id; Ink.undo = []; Ink.redo = []; }
  const list = S.song.drawings || [];
  Ink.cache = [];
  const bars = S.kind === 'tab' ? tabBarBounds() : null;
  for (const L of inkLayers()) {
    L.svg.innerHTML = '';
    if (!inkShown()) continue;
    const ctx = { bars, pageW: L.pg ? L.pg.el.offsetWidth : 0 };
    for (const s of list) {
      if (S.kind === 'pdf' ? s.page !== L.page : s.page != null || s.track !== S.trackIdx) continue;
      const o = strokeOnScreen(s, ctx); if (!o) continue;
      L.svg.append(strokeEl(s.tool, s.color, o.pts, o.W));
      Ink.cache.push({ s, layer: L.el, pts: o.pts, W: o.W });
    }
  }
  $('#btnDraw').disabled = false;
  syncInkUi();
}

/* ------------------------------------------------------------------ */
/* Pen, mouse and finger input                                         */
/* ------------------------------------------------------------------ */
function wireLayer(el, pg) {
  el.addEventListener('pointerdown', e => inkDown(e, el, pg));
  el.addEventListener('pointermove', e => inkMove(e, el));
  el.addEventListener('pointerup', e => inkUp(e, el));
  el.addEventListener('pointercancel', e => inkUp(e, el, true));
  el.addEventListener('contextmenu', e => { if (Ink.on) e.preventDefault(); });
}
/* the in-between points the browser gathered since the last move (an empty list on some browsers) */
const coalesced = e => { const l = e.getCoalescedEvents?.(); return l?.length ? l : [e]; };
const capture = (el, id) => { try { el.setPointerCapture(id); } catch { /* not a live pointer */ } };
const localXY = (e, el) => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
/* The pen's eraser end (or its side button with the eraser) erases whatever tool is picked. */
const isEraserInput = e => e.pointerType === 'pen' && ((e.buttons & 32) || e.button === 5);
function inkDown(e, el, pg) {
  if (!Ink.on) return;
  e.preventDefault(); e.stopPropagation();
  if (e.pointerType === 'touch' && (!Ink.fingerDraws || Date.now() < Ink.penUntil || Ink.live)) { startPan(e, el); return; }
  if (Ink.live || Ink.erasing) return;
  if (e.pointerType === 'pen') { Ink.penUntil = Date.now() + 800; endPan(); }
  capture(el, e.pointerId);
  showInkBar();
  if (Ink.tool === 'eraser' || isEraserInput(e)) { Ink.erasing = { id: e.pointerId, removed: [] }; eraseAt(el, ...localXY(e, el)); return; }
  const [x, y] = localXY(e, el);
  const tool = Ink.tool, [ci, wi] = Ink.pick[tool];
  const pts = [[x, y, e.pointerType === 'pen' ? e.pressure || 0.5 : 0.5]];
  const live = { id: e.pointerId, el, pg, tool, color: INK_COLORS[tool][ci], W: INK_WIDTHS[tool][wi] * (pg ? pg.el.offsetWidth / PDF_REF_W : tabScale()), pts, pen: e.pointerType === 'pen' };
  live.path = strokeEl(tool, live.color, pts, live.W); el.firstChild.append(live.path);
  Ink.live = live;
}
function inkMove(e, el) {
  if (Ink.pan && e.pointerId === Ink.pan.id) { movePan(e); return; }
  if (Ink.erasing && e.pointerId === Ink.erasing.id) { for (const c of coalesced(e)) eraseAt(el, ...localXY(c, el)); return; }
  const L = Ink.live; if (!L || e.pointerId !== L.id) return;
  if (L.pen) Ink.penUntil = Date.now() + 800;
  for (const c of coalesced(e)) {
    const [x, y] = localXY(c, el), last = L.pts[L.pts.length - 1];
    if (Math.hypot(x - last[0], y - last[1]) < 1.2) continue; // skip points closer than about a pixel
    L.pts.push([x, y, L.pen ? c.pressure || 0.5 : 0.5]);
  }
  if (!L.raf) L.raf = requestAnimationFrame(() => {
    L.raf = 0; if (Ink.live !== L) return;
    L.tool === 'hl' ? L.path.setAttribute('d', lineD(L.pts)) : L.path.setAttribute('d', outlineD(L.pts, L.W));
  });
}
function inkUp(e, el, cancelled = false) {
  if (Ink.pan && e.pointerId === Ink.pan.id) { endPan(true); return; }
  if (Ink.erasing && e.pointerId === Ink.erasing.id) {
    const gone = Ink.erasing.removed; Ink.erasing = null;
    if (gone.length) { Ink.undo.push({ del: gone }); Ink.redo = []; saveSong(); }
    scheduleInkHide(); syncInkUi(); return;
  }
  const L = Ink.live; if (!L || e.pointerId !== L.id) return;
  Ink.live = null; cancelAnimationFrame(L.raf);
  if (cancelled && L.pts.length < 3) { L.path.remove(); return; }
  const s = saveStroke(L);
  L.path.remove();
  if (s) { (S.song.drawings ??= []).push(s); Ink.undo.push({ add: [s] }); Ink.redo = []; saveSong(); }
  drawInk(); scheduleInkHide(); syncInkUi();
}
/* Turn a finished stroke into saved form, pinned to its bar or page. */
function saveStroke(L) {
  let pts = L.pts;
  if (pts.length > 2) pts = pts.map((p, i) => i === 0 || i === pts.length - 1 ? p : [(pts[i - 1][0] + 2 * p[0] + pts[i + 1][0]) / 4, (pts[i - 1][1] + 2 * p[1] + pts[i + 1][1]) / 4, p[2]]); // smooth the jitter a little
  const base = { id: uid(), tool: L.tool, color: L.color };
  if (L.pg) {
    const W = L.pg.el.offsetWidth || 1;
    return { ...base, page: L.pg.i, w: r2(L.W * PDF_REF_W / W), pts: pts.map(([x, y, p]) => [r4(x / W), r4(y / W), r2(p)]) };
  }
  const mb = tabBarAt(pts[0][0], pts[0][1]); if (!mb) return null;
  const v = mb.visualBounds, sc = tabScale();
  return { ...base, track: S.trackIdx, bar: mb.index, w: r2(L.W / sc), pts: pts.map(([x, y, p]) => [r4((x - v.x) / v.w), r1((y - v.y) / sc), r2(p)]) };
}
/* Erase whole strokes the eraser touches. */
function eraseAt(el, x, y) {
  const R = 10, list = S.song.drawings || [];
  for (const c of Ink.cache) {
    if (c.layer !== el || !list.includes(c.s)) continue;
    const reach = R + c.W / 2;
    let hit = false;
    for (let i = 0; i < c.pts.length && !hit; i++) {
      const a = c.pts[i], b = c.pts[i + 1] || a;
      const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
      const t = l2 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2)) : 0;
      hit = Math.hypot(x - (a[0] + t * dx), y - (a[1] + t * dy)) <= reach;
    }
    if (hit) { list.splice(list.indexOf(c.s), 1); Ink.erasing?.removed.push(c.s); }
  }
  if (Ink.erasing?.removed.length) drawInk();
}
/* A finger scrolls the sheet (drawing mode stops the browser's own scrolling, so the pen can draw). */
function startPan(e, el) {
  if (Ink.pan) return;
  capture(el, e.pointerId);
  Ink.pan = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), vx: 0, vy: 0 };
  cancelAnimationFrame(Ink.glide);
}
function movePan(e) {
  const p = Ink.pan, sc = $('#sheetScroll'), now = performance.now(), dt = Math.max(1, now - p.t);
  const dx = e.clientX - p.x, dy = e.clientY - p.y;
  sc.scrollLeft -= dx; sc.scrollTop -= dy;
  p.vx = 0.8 * (dx / dt) + 0.2 * p.vx; p.vy = 0.8 * (dy / dt) + 0.2 * p.vy;
  p.x = e.clientX; p.y = e.clientY; p.t = now;
}
function endPan(glide = false) {
  const p = Ink.pan; Ink.pan = null; if (!p || !glide) return;
  let vx = p.vx, vy = p.vy, last = performance.now();
  const sc = $('#sheetScroll');
  const step = now => {
    const dt = now - last; last = now;
    sc.scrollLeft -= vx * dt; sc.scrollTop -= vy * dt;
    vx *= Math.pow(0.995, dt); vy *= Math.pow(0.995, dt);
    if (Math.hypot(vx, vy) > 0.02) Ink.glide = requestAnimationFrame(step);
  };
  if (Math.hypot(vx, vy) > 0.1) Ink.glide = requestAnimationFrame(step);
}

/* ------------------------------------------------------------------ */
/* Undo, redo, clear                                                   */
/* ------------------------------------------------------------------ */
/* Each step is { add: strokes } (they were drawn) or { del: strokes } (they were erased or cleared).
   Undo does the opposite of the step, redo does it again. */
function inkUndo(redo = false) {
  const from = redo ? Ink.redo : Ink.undo, to = redo ? Ink.undo : Ink.redo;
  const op = from.pop(); if (!op || !S.song) return;
  const list = (S.song.drawings ??= []);
  const remove = arr => { for (const s of arr) { const i = list.indexOf(s); if (i >= 0) list.splice(i, 1); } };
  const putBack = arr => { for (const s of arr) if (!list.includes(s)) list.push(s); };
  if (op.add) redo ? putBack(op.add) : remove(op.add);
  if (op.del) redo ? remove(op.del) : putBack(op.del);
  to.push(op);
  saveSong(); drawInk(); syncInkUi();
}
async function inkClear() {
  const list = S.song?.drawings || [];
  let gone, what;
  if (S.kind === 'pdf') {
    const page = currentPdfPage(); gone = list.filter(s => s.page === page); what = `page ${page + 1}`;
  } else { gone = list.filter(s => s.page == null && s.track === S.trackIdx); what = 'this part'; }
  if (!gone.length) { toast(`No drawings on ${what}.`); return; }
  if (!await confirmBox('Clear drawings?', `Remove all ${gone.length} drawing${gone.length === 1 ? '' : 's'} on ${what}? You can undo this until you leave the song.`, 'Clear')) return;
  S.song.drawings = list.filter(s => !gone.includes(s));
  Ink.undo.push({ del: gone }); Ink.redo = [];
  saveSong(); drawInk(); syncInkUi();
}
function currentPdfPage() {
  const sc = $('#sheetScroll').getBoundingClientRect(), mid = sc.top + sc.height / 2;
  for (const pg of Pdf.state.pages) { const r = pg.el.getBoundingClientRect(); if (r.bottom >= mid) return pg.i; }
  return 0;
}

/* ------------------------------------------------------------------ */
/* Drawing mode, the side bar, fullscreen                              */
/* ------------------------------------------------------------------ */
function setDrawMode(on) {
  if (on && !S.song) return;
  if (on && S.kind === 'tab' && !S.score) return;
  if (Ink.on === on) { syncInkUi(); return; }
  Ink.on = on;
  if (on) {
    if (S.fmode) setFingerMode(false, true);
    if (S.emode) setEditMode(false);
    if (S.kind === 'pdf') Pdf.clearSelection(); else clearSelection();
    if (!Prefs.get('ink', true)) { Prefs.set('ink', true); syncViewUi(); }
    drawInk(); showInkBar();
    if (!Prefs.get('inkHinted')) { Prefs.set('inkHinted', true); toast('Drawing: draw with a pen or the mouse; a finger scrolls (turn on ✋ to draw with a finger). The pen\'s eraser end erases. D or ✓ when done.'); }
  } else { Ink.live?.path.remove(); Ink.live = null; Ink.erasing = null; endPan(); }
  syncInkUi(); renderSelection(); // the panel shows drawing tips while drawing
}
function setInkTool(t) {
  Ink.tool = t; Prefs.set('inkTool', t);
  if (!Ink.on) setDrawMode(true);
  syncInkUi(); keepInkBar();
}
function setInkPick(ci, wi) {
  const t = Ink.tool === 'eraser' ? 'pen' : Ink.tool;
  Ink.pick[t] = [ci ?? Ink.pick[t][0], wi ?? Ink.pick[t][1]]; Prefs.set('inkPick', Ink.pick);
  if (Ink.tool === 'eraser') Ink.tool = 'pen';
  syncInkUi(); keepInkBar();
}
async function setFullscreen(on) {
  on = on ?? !isFull();
  document.body.classList.toggle('sheet-only', on);
  const de = document.documentElement, fsEl = document.fullscreenElement || document.webkitFullscreenElement;
  try {
    if (on && !fsEl) await (de.requestFullscreen?.() || de.webkitRequestFullscreen?.());
    if (!on && fsEl) await (document.exitFullscreen?.() || document.webkitExitFullscreen?.());
  } catch { /* the browser said no (e.g. an iPhone): the bars still hide */ }
  if (on) showInkBar();
  syncInkUi();
}
/* The side bar shows while drawing or in fullscreen; it slides away after a while without drawing and comes
   back with the pen, a click on the small tab it leaves at the edge, or the mouse at the left edge. */
function showInkBar() { const b = $('#inkBar'); if (!b) return; b.classList.remove('away'); scheduleInkHide(); }
function keepInkBar() { showInkBar(); }
function scheduleInkHide() {
  clearTimeout(Ink.hideT);
  Ink.hideT = setTimeout(() => {
    const b = $('#inkBar');
    if (!b || Ink.live || !$('#inkPop').hidden || b.matches(':hover')) { scheduleInkHide(); return; }
    b.classList.add('away');
  }, INK_HIDE_MS);
}
function syncInkUi() {
  const bar = $('#inkBar'); if (!bar) return;
  const show = !!S.song && (Ink.on || isFull());
  bar.hidden = !show; $('#inkTab').hidden = !show;
  document.body.classList.toggle('drawing', Ink.on);
  $('#btnDraw')?.classList.toggle('on', Ink.on);
  for (const b of $$('#inkBar [data-tool]')) b.classList.toggle('on', Ink.on && b.dataset.tool === Ink.tool);
  const t = Ink.tool === 'eraser' ? 'pen' : Ink.tool, [ci, wi] = Ink.pick[t];
  $('#inkColorDot').style.background = inkShownColor(INK_COLORS[t][ci]);
  $('#inkColorDot').classList.toggle('hl', t === 'hl');
  $('#inkFinger').classList.toggle('on', Ink.fingerDraws);
  $('#inkUndo').disabled = !Ink.undo.length; $('#inkRedo').disabled = !Ink.redo.length;
  $('#inkFull').title = isFull() ? 'Leave fullscreen (Esc)' : 'Fullscreen';
  $('#inkFull').innerHTML = isFull() ? INK_ICONS.unfull : INK_ICONS.full;
  $('#inkDone').hidden = !Ink.on;
  $('#inkLabels').hidden = S.kind !== 'tab';
  $('#inkLabels').classList.toggle('on', !!S.fmode);
  // in the browser's fullscreen, Esc would leave it: while labelling, a short Esc stops the label instead
  // (Chrome / Edge: hold Esc to leave fullscreen)
  const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
  if (S.fmode && fsEl) navigator.keyboard?.lock?.(['Escape']).catch(() => { }); else navigator.keyboard?.unlock?.();
  $('#btnFull')?.classList.toggle('on', isFull());
  const pop = $('#inkPop');
  if (!pop.hidden) renderInkPop();
}
function renderInkPop() {
  const pop = $('#inkPop'), t = Ink.tool === 'eraser' ? 'pen' : Ink.tool, [ci, wi] = Ink.pick[t];
  pop.innerHTML = '';
  pop.append(
    h('div', { class: 'row' }, INK_COLORS[t].map((c, i) => h('button', { class: i === ci ? 'pick' : '', title: t === 'hl' ? 'Highlighter colour' : 'Pen colour', onclick: () => setInkPick(i, null) }, h('span', { class: 'dot' + (t === 'hl' ? ' hl' : ''), style: `background:${inkShownColor(c)}` })))),
    h('div', { class: 'row' }, INK_WIDTHS[t].map((w, i) => h('button', { class: i === wi ? 'pick' : '', title: ['Thin', 'Medium', 'Thick'][i], onclick: () => setInkPick(null, i) }, h('span', { class: 'w', style: `height:${Math.min(12, Math.max(2, w * (t === 'hl' ? 0.45 : 1.2)))}px` })))));
}
const INK_ICONS = {
  pen: '<svg viewBox="0 0 24 24"><path d="M4 20l4-1 11-11-3-3L5 16z"/><path d="M14 6l3 3"/></svg>',
  hl: '<svg viewBox="0 0 24 24"><path d="M9 14l-4 4v2h4l4-4"/><path d="M9 14l6-10 5 5-10 6z"/></svg>',
  eraser: '<svg viewBox="0 0 24 24"><path d="M19 20H8l-4-4a2 2 0 010-3l9-9a2 2 0 013 0l4 4a2 2 0 010 3l-8 9"/><path d="M18 13l-6-6"/></svg>',
  undo: '<svg viewBox="0 0 24 24"><path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 010 10h-1"/></svg>',
  redo: '<svg viewBox="0 0 24 24"><path d="M15 14l5-5-5-5"/><path d="M20 9H9a5 5 0 000 10h1"/></svg>',
  clear: '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M5 7l1 13h12l1-13M9 7V4h6v3"/></svg>',
  hand: '<svg viewBox="0 0 24 24"><path d="M8 13V5.5a1.5 1.5 0 013 0V12M11 11.5v-2a1.5 1.5 0 013 0V12M14 10.5a1.5 1.5 0 013 0V12M17 11.5a1.5 1.5 0 013 0V16a6 6 0 01-6 6h-2a6 6 0 01-5-3l-2.7-4.6a1.5 1.5 0 012.6-1.5L8 15"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M7 4v16l13-8z" class="fill"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><path d="M7 4h3v16H7zM14 4h3v16h-3z" class="fill"/></svg>',
  full: '<svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>',
  unfull: '<svg viewBox="0 0 24 24"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>',
  done: '<svg viewBox="0 0 24 24"><path d="M5 12l5 5 9-10"/></svg>',
  finger: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M10 9.6l2.6-1.6v8.4M10 16.4h5.2"/></svg>',
};
function buildInkBar() {
  const b = (id, icon, title, onclick, extra = {}) => { const el = h('button', { id, title, onclick, ...extra }); el.innerHTML = INK_ICONS[icon]; return el; };
  const sep = () => h('span', { class: 'sep' });
  const color = h('button', { id: 'inkColor', title: 'Colour and width', onclick: e => { e.stopPropagation(); const p = $('#inkPop'); p.hidden = !p.hidden; if (!p.hidden) renderInkPop(); keepInkBar(); } }, h('span', { class: 'dot', id: 'inkColorDot' }));
  const play = b('inkPlay', 'play', 'Play / pause (Space)', () => { $('#btnPlay').click(); keepInkBar(); });
  const bar = h('div', { id: 'inkBar', class: 'ink-bar', hidden: true },
    b('', 'pen', 'Pen', () => setInkTool('pen'), { 'data-tool': 'pen' }),
    b('', 'hl', 'Highlighter', () => setInkTool('hl'), { 'data-tool': 'hl' }),
    b('', 'eraser', 'Eraser: touch a drawing to remove it (the pen\'s eraser end works too)', () => setInkTool('eraser'), { 'data-tool': 'eraser' }),
    sep(), h('span', { class: 'cwrap' }, color, h('div', { id: 'inkPop', class: 'ink-pop', hidden: true })), sep(),
    b('inkUndo', 'undo', 'Undo (Ctrl+Z)', () => { inkUndo(); keepInkBar(); }),
    b('inkRedo', 'redo', 'Redo (Ctrl+Y)', () => { inkUndo(true); keepInkBar(); }),
    b('inkClear', 'clear', 'Clear the drawings on this page (PDF) or part', () => { inkClear(); keepInkBar(); }),
    sep(),
    b('inkFinger', 'hand', 'Finger draws: off = only a pen or the mouse draws and a finger scrolls', () => { Ink.fingerDraws = !Ink.fingerDraws; Prefs.set('inkFinger', Ink.fingerDraws); syncInkUi(); keepInkBar(); }),
    sep(),
    // fingering labels from the side bar too (in fullscreen the top bar's Fingering button is hidden)
    b('inkLabels', 'finger', 'Fingering: tap a note, then type a finger (G). Tap again when done.', () => { setFingerMode(!S.fmode); keepInkBar(); }),
    play,
    b('inkFull', 'full', 'Fullscreen', () => setFullscreen()),
    b('inkDone', 'done', 'Done drawing (D)', () => setDrawMode(false)));
  bar.addEventListener('pointerdown', e => { e.stopPropagation(); keepInkBar(); });
  const tab = h('button', { id: 'inkTab', class: 'ink-tab', hidden: true, title: 'Show the drawing tools', onclick: () => showInkBar() });
  tab.innerHTML = INK_ICONS.pen;
  document.body.append(bar, tab);
  // mirror the play button's state, and close the colour panel on a click elsewhere
  new MutationObserver(() => { play.innerHTML = /❚/.test($('#btnPlay').textContent) ? INK_ICONS.pause : INK_ICONS.play; }).observe($('#btnPlay'), { childList: true, characterData: true, subtree: true });
  addEventListener('pointerdown', e => { const p = $('#inkPop'); if (!p.hidden && !e.target.closest('#inkPop, #inkColor')) p.hidden = true; });
  addEventListener('mousemove', e => { if (!bar.hidden && bar.classList.contains('away') && e.clientX < 24) showInkBar(); });
  const fsChange = () => { if (!(document.fullscreenElement || document.webkitFullscreenElement) && isFull()) { document.body.classList.remove('sheet-only'); syncInkUi(); } };
  document.addEventListener('fullscreenchange', fsChange); document.addEventListener('webkitfullscreenchange', fsChange);
  syncInkUi();
}
/* Keys: D drawing on/off; while drawing Ctrl+Z / Ctrl+Y (or Ctrl+Shift+Z) undo and redo, Esc stops drawing.
   Esc also leaves fullscreen when the browser didn't go fullscreen itself. Returns true when the key was used. */
function inkKey(e) {
  if (!S.song) return false;
  const k = e.key.toLowerCase();
  if (Ink.on && (e.ctrlKey || e.metaKey) && (k === 'z' || k === 'y')) { e.preventDefault(); inkUndo(k === 'y' || e.shiftKey); return true; }
  if (e.ctrlKey || e.altKey || e.metaKey) return false;
  if (k === 'd') { setDrawMode(!Ink.on); return true; }
  if (e.key === 'Escape' && Ink.on) { setDrawMode(false); return true; }
  if (e.key === 'Escape' && isFull() && !S.fmode) { setFullscreen(false); return true; }
  return false;
}
function toggleInkShown() {
  Prefs.set('ink', !Prefs.get('ink', true));
  if (!Prefs.get('ink', true) && Ink.on) setDrawMode(false);
  syncViewUi(); drawInk();
}
