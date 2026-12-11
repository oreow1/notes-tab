/* notes-tab: steady redraws.
   Plain script (no build step); shares the page's globals with the other files, see core.js.

   Whenever the sheet is drawn again for the same song (a note edited, a label or mark added, a view setting changed):
   - the old drawing stays on screen, unchanged, until the new one is fully drawn, then the two swap in one frame
     (alphaTab fills in each line only once it is on screen, so without this the lines blink empty);
   - the bar being worked on (the note picked in Edit or Fingering, else the top bar on screen) stays at the same
     place on screen, even when a line above it gets taller or bars move to another line. */
'use strict';

const Steady = { ghost: null, shift: 0, anchor: null, layoutSong: null, timer: 0 };

/* The top of a bar's staff on the shown part (y in the sheet), or null if it isn't drawn. A part with a staff and a
   jianpu line has two; the top one is used. A bar inside joined empty bars is where the joined bar is. */
function steadyBarTop(bl, bar, staff = 0) {
  let near = null;
  for (const sys of bl.staffSystems) for (const mb of sys.bars) if (mb.index <= bar && (!near || mb.index > near.index)) near = mb;
  if (near && near.index !== bar && !S.score?.stylesheet?.perTrackMultiBarRest?.size) near = null;
  for (const mb of near ? [near] : []) {
    let y = null;
    for (const bb of mb.bars || []) {
      const st = bb.bar?.staff; if (!st || st.track.index !== S.trackIdx || st.index !== staff) continue;
      if (y == null || bb.visualBounds.y < y) y = bb.visualBounds.y;
    }
    return y ?? mb.visualBounds.y;
  }
  return null;
}
/* Where the sheet (#at) starts in the scroll view right now. */
const steadyBase = () => $('#at').getBoundingClientRect().top - $('#sheetScroll').getBoundingClientRect().top;

/* Remember what is on screen, just before alphaTab draws the sheet again. */
function steadyHold() {
  const bl = S.api?.boundsLookup, sc = $('#sheetScroll');
  // a new song starts at the top; a print draws its own layout
  if (!bl || !S.song || Steady.layoutSong !== S.song.id || S.kind !== 'tab' || S.printSaved || S.printOpts) { steadyDrop(); return; }
  const base = steadyBase(), vh = sc.clientHeight;
  let a = null;
  const sel = S.nsel || S.fedit;
  if (sel && sel.track === S.trackIdx) {
    const y = steadyBarTop(bl, sel.bar, sel.staff ?? 0);
    if (y != null && base + y > -60 && base + y < vh) a = { bar: sel.bar, staff: sel.staff ?? 0, at: base + y };
  }
  if (!a) {
    // else the first line that is on screen, by its last bar: what follows it stays put even when bars before it
    // change size (empty bars joined or not, a bar added)
    for (const sys of bl.staffSystems) {
      const r = sys.visualBounds || sys.realBounds;
      if (base + r.y + r.h < 0) continue;
      const mb = sys.bars[sys.bars.length - 1]; if (!mb) continue;
      const y = steadyBarTop(bl, mb.index); if (y != null) a = { bar: mb.index, staff: 0, at: base + y };
      break;
    }
  }
  if (!Steady.anchor) Steady.anchor = a; // a redraw already waiting keeps the place it started from
  if (Steady.ghost) { // another redraw before the last one was shown: wait for this one instead
    Steady.watch?.disconnect(); Steady.watch = null;
    clearTimeout(Steady.timer); Steady.timer = setTimeout(steadyDrop, 4000);
  }
  // the old drawing, frozen on top until the new one is ready
  if (!Steady.ghost) {
    const host = $('#at'), surf = $('.at-surface', host), ov = $('.ov', host);
    if (surf) {
      const g = h('div', { class: 'at-ghost', 'aria-hidden': 'true', inert: '' });
      const place = (src, c) => Object.assign(c.style, { position: 'absolute', left: src.offsetLeft + 'px', top: src.offsetTop + 'px', width: src.offsetWidth + 'px', height: src.offsetHeight + 'px' });
      const cs = surf.cloneNode(true); place(surf, cs); g.append(cs);
      if (ov) {
        const co = ov.cloneNode(true); place(ov, co);
        // the copy's label box must not be taken for the real one
        for (const el of co.querySelectorAll('.fing-edit')) { el.classList.replace('fing-edit', 'fing-edit-g'); el.value = $('.fing-edit', ov)?.value ?? el.value; }
        g.append(co);
      }
      host.append(g);
      Steady.ghost = g; Steady.shift = 0;
      host.classList.add('at-swapping');
      clearTimeout(Steady.timer); Steady.timer = setTimeout(steadyDrop, 4000); // never keep it if a drawing fails
    }
  }
}
/* After the drawing: put the anchored bar back where it was, then swap once the lines on screen are filled in. */
function steadyAfterRender() {
  Steady.layoutSong = S.song?.id ?? null;
  const a = Steady.anchor; Steady.anchor = null;
  const bl = S.api?.boundsLookup, sc = $('#sheetScroll');
  if (a && bl) {
    const y = steadyBarTop(bl, a.bar, a.staff);
    if (y != null) {
      const before = sc.scrollTop;
      sc.scrollTop += steadyBase() + y - a.at;
      const moved = sc.scrollTop - before;
      if (Steady.ghost && moved) { Steady.shift += moved; Steady.ghost.style.transform = `translateY(${Steady.shift}px)`; }
    }
  }
  if (!Steady.ghost) return;
  // alphaTab fills a line once it is on screen: swap as soon as every line on screen is filled in
  const surf = $('#at > .at-surface'), v = sc.getBoundingClientRect();
  const ready = () => {
    for (const d of $$('#at > .at-surface > div')) {
      const r = d.getBoundingClientRect();
      if (r.bottom > v.top && r.top < v.bottom && r.height > 0 && !d.childElementCount) return false;
    }
    return true;
  };
  if (!surf || ready()) { steadyDrop(); return; }
  Steady.watch = new MutationObserver(() => { if (ready()) steadyDrop(); });
  Steady.watch.observe(surf, { childList: true, subtree: true });
  clearTimeout(Steady.timer); Steady.timer = setTimeout(steadyDrop, 800); // never wait longer than this
}
function steadyDrop() {
  clearTimeout(Steady.timer);
  Steady.watch?.disconnect(); Steady.watch = null;
  Steady.ghost?.remove(); Steady.ghost = null; Steady.shift = 0; Steady.anchor = null;
  $('#at')?.classList.remove('at-swapping');
}
/* Every redraw goes through here: alphaTab's render and renderScore remember the place first. */
function wireSteady(api) {
  const render = api.render.bind(api), renderScore = api.renderScore.bind(api);
  api.render = (...a) => { steadyHold(); return render(...a); };
  api.renderScore = (...a) => { steadyHold(); return renderScore(...a); };
  api.postRenderFinished.on(steadyAfterRender);
}
