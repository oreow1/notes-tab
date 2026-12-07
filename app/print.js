/* notes-tab: print / save as PDF.
   Plain script (no build step); shares the page's globals with the other files, see core.js. */
'use strict';

/* ------------------------------------------------------------------ */
/* Print / Save as PDF                                                 */
/* ------------------------------------------------------------------ */
function openPrint() {
  if (S.kind !== 'tab' || !S.score) return;
  $('#viewPop').hidden = true;
  const box = (key, def, text) => { const c = h('input', { type: 'checkbox' }); c.checked = Prefs.get(key, def); return [c, h('label', { class: 'check' }, c, ' ', text)]; };
  const [lab, labRow] = box('printLabels', Prefs.get('labels', true), 'Fingering labels & bar notes');
  const [marks, marksRow] = box('printMarks', false, 'Highlight colours & sections');
  const [ink, inkRow] = box('printInk', Prefs.get('ink', true), 'Drawings');
  const [themed, themedRow] = box('printThemed', false, 'Use the theme’s colours (off: black on white)');
  const go = () => {
    Prefs.set('printLabels', lab.checked); Prefs.set('printMarks', marks.checked); Prefs.set('printInk', ink.checked); Prefs.set('printThemed', themed.checked);
    Modal.close(); printSheet({ labels: lab.checked, marks: marks.checked, ink: ink.checked, themed: themed.checked });
  };
  Modal.open([
    h('h3', {}, 'Print or save as PDF'),
    h('div', { class: 'print-opts' }, labRow, marksRow, inkRow, themedRow),
    h('p', { class: 'small muted' }, 'Prints black on white unless “Use the theme’s colours” is ticked.'),
    h('p', { class: 'small muted' }, 'The browser’s print window opens next. For a PDF, choose “Save as PDF” as the printer.'),
    h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => Modal.close() }, 'Cancel'), h('button', { class: 'btn primary', onclick: go }, 'Print…')),
  ]);
}
/* Wait until alphaTab has finished drawing, including the re-draw that may follow when the bar-note room is resized. */
async function renderSettled(start) {
  const seq = S.renderSeq;
  if (start) S.api.render();
  for (let i = 0; i < 300 && S.renderSeq === seq; i++) await new Promise(r => setTimeout(r, 50));
  for (let quiet = 0, i = 0; quiet < 4 && i < 300; i++) { const s = S.renderSeq; await new Promise(r => setTimeout(r, 60)); quiet = s === S.renderSeq && $('#loading').hidden ? quiet + 1 : 0; }
}
/* Draw the sheet at page width, copy each line (with its labels) into a print block that never splits across pages, print, then put the screen view back. */
async function preparePrint(opts) {
  if (S.playing) S.api.pause(); cancelCountIn();
  if (S.fmode) setFingerMode(false, true);
  if (Ink.on) setDrawMode(false);
  $('#printRoot')?.remove();
  const d = S.api.settings.display, core = S.api.settings.core;
  S.printSaved = { scale: d.scale, lazy: core.enableLazyLoading };
  S.printOpts = opts;
  document.body.classList.add('print-prep');
  $('#loading').textContent = 'Preparing the print…';
  d.scale = 0.95; core.enableLazyLoading = false;
  setSheetColors(!opts.themed); // black on white unless the theme's colours were asked for
  ensureLabelSpace(false); S.api.updateSettings();
  await renderSettled(true);
  const root = h('div', { id: 'printRoot', class: opts.themed ? 'themed' : '' });
  if (!opts.themed) { // on white paper: your highlight opacity of a theme with a white sheet
    const t = isLight(getComputedStyle(document.documentElement).getPropertyValue('--paper').trim()) ? curTheme() : 'light';
    applyHlOpacity(root, t);
  }
  const surf = $('#at .at-surface'), ov = $('#at .ov');
  const parts = [...surf.children].filter(p => p.offsetHeight > 0).sort((a, b) => a.offsetTop - b.offsetTop);
  const skip = '.sel, .loopband, .float-bar, .fing-edit, .note-mark' + (opts.marks ? '' : ', .hl, .sec, .sec-tag');
  const marks = [...(ov?.children || [])].filter(el => !el.matches(skip));
  const ink = opts.ink ? $('#at .ink') : null, atH = $('#at').offsetHeight;
  for (const p of parts) {
    const top = p.offsetTop, hgt = p.offsetHeight;
    const block = h('div', { class: 'print-block', style: `height:${hgt}px;width:${p.offsetWidth}px` });
    // alphaTab's music-font rule needs the copy inside an "at-surface at" element
    const c = p.cloneNode(true); c.style.top = '0px'; c.style.left = '0px';
    block.append(h('div', { class: 'at-surface at', style: 'position:absolute;left:0;top:0;width:100%;height:100%' }, c));
    const bov = h('div', { class: 'ov', style: `--ls:${d.scale}` });
    for (const el of marks) { const y = el.offsetTop; if (y >= top && y < top + hgt) { const k = el.cloneNode(true); k.style.top = (y - top) + 'px'; bov.append(k); } }
    block.append(bov);
    // the drawings: one copy of the whole drawing layer per line, shifted up so this line's part shows
    if (ink) { const k = ink.cloneNode(true); k.style.cssText = `position:absolute;left:0;top:${-top}px;width:100%;height:${atH}px;pointer-events:none`; block.append(k); }
    root.append(block);
  }
  document.body.append(root);
  await endPrintLayout();
  return root;
}
async function endPrintLayout() {
  const d = S.api.settings.display, core = S.api.settings.core, s = S.printSaved; if (!s) return;
  S.printSaved = null; S.printOpts = null;
  document.body.classList.remove('print-prep');
  d.scale = s.scale; core.enableLazyLoading = s.lazy;
  setSheetColors();
  ensureLabelSpace(false); S.api.updateSettings();
  await renderSettled(true);
  $('#loading').textContent = 'Loading…';
}
async function printSheet(opts) {
  try { await preparePrint(opts); }
  catch (e) { console.error(e); toast('Could not prepare the print: ' + e.message, true); await endPrintLayout(); return; }
  const done = () => { $('#printRoot')?.remove(); removeEventListener('afterprint', done); };
  addEventListener('afterprint', done);
  window.print();
}
