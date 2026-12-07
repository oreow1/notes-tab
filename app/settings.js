/* notes-tab: Settings (the third tab of the ? window): theme and colours, fonts, sizes and spacing for the sheet and the app.
   Plain script (no build step); shares the page's globals with the other files, see core.js.
   The settings apply to every song and live in Prefs 'look'. Font files people add are kept in the
   IndexedDB key-value store ('fonts': [{ name, data }]) and loaded as FontFaces at start-up. */
'use strict';

const LOOK_DEFAULTS = {
  hand: 'Petaluma Script', tab: 'Arial', jianpu: 'Arial', text: 'Georgia', ui: 'Segoe UI', music: 'petaluma',
  labelSize: 100, noteSize: 100, tabSize: 100, jianpuSize: 100, uiSize: 100, noteSpace: 100, barsPerRow: 0,
};
const look = () => ({ ...LOOK_DEFAULTS, ...Prefs.get('look', {}) });
function setLook(changes) { Prefs.set('look', { ...Prefs.get('look', {}), ...changes }); }

/* Fonts most computers have, by kind. Only the ones found on this computer are offered (see fontInstalled). */
const FONT_GROUPS = [
  ['Handwriting', ['Petaluma Script', 'Segoe Print', 'Segoe Script', 'Ink Free', 'MV Boli', 'Comic Sans MS', 'Bradley Hand', 'Chalkboard', 'Noteworthy', 'Marker Felt']],
  ['Sans-serif', ['Arial', 'Segoe UI', 'Calibri', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Bahnschrift', 'Helvetica', 'Avenir', 'Roboto']],
  ['Serif', ['Georgia', 'Times New Roman', 'Cambria', 'Palatino Linotype', 'Book Antiqua', 'Constantia', 'Garamond', 'Baskerville']],
  ['Chinese 中文', ['KaiTi', 'Microsoft YaHei', 'SimSun', 'SimHei', 'FangSong', 'DengXian', 'PingFang SC', 'Songti SC', 'Kaiti SC']],
  ['Monospace', ['Consolas', 'Courier New', 'Menlo']],
];
// what each font setting falls back to if its font is missing
const FONT_FALLBACK = { hand: 'cursive', tab: 'sans-serif', jianpu: 'sans-serif', text: 'serif', ui: 'sans-serif' };
const cssFamily = (name, kind) => `"${name.replace(/"/g, '')}", ${FONT_FALLBACK[kind]}`;

const UserFonts = []; // fonts added by the user this browser: { name, data }

/* Is a font on this computer? Text drawn in it must differ in width from the plain fallbacks. */
const fontSeen = new Map();
function fontInstalled(name) {
  if (name === 'Petaluma Script' || UserFonts.some(f => f.name === name)) return true;
  if (fontSeen.has(name)) return fontSeen.get(name);
  const ctx = (fontInstalled.c ||= document.createElement('canvas').getContext('2d'));
  const txt = 'mmmmmmmmmmlli1WQ@#简谱菊花台', width = f => { ctx.font = f; return ctx.measureText(txt).width; };
  const ok = ['monospace', 'serif', 'sans-serif'].some(b => width(`40px "${name}", ${b}`) !== width(`40px ${b}`));
  fontSeen.set(name, ok);
  return ok;
}

/* Font files the user added: loaded before the first song is drawn. */
async function loadUserFonts() {
  if (!DB.db) return;
  const list = await DB.getKv('fonts').catch(() => null) || [];
  for (const f of list) {
    try { const ff = new FontFace(f.name, f.data); await ff.load(); document.fonts.add(ff); UserFonts.push(f); }
    catch (e) { console.warn('font', f.name, e); }
  }
}
/* The family name inside a .ttf / .otf / .ttc (its first font) / .woff file (its 'name' table: the typographic family, else the
   family), or null. A .woff2 is compressed with Brotli, which the browser can't unpack for us: null. */
async function fontFileName(buf) {
  const v = new DataView(buf);
  const tag = o => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  let name = null; // the 'name' table as a DataView
  const sig = tag(0);
  if (sig === 'wOFF') {
    const n = v.getUint16(12);
    for (let i = 0; i < n; i++) {
      const e = 44 + i * 20;
      if (tag(e) !== 'name') continue;
      const off = v.getUint32(e + 4), comp = v.getUint32(e + 8), orig = v.getUint32(e + 12);
      let bytes = new Uint8Array(buf, off, comp);
      if (comp < orig) bytes = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
      name = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    }
  } else if (sig === 'ttcf' || sig === 'OTTO' || sig === 'true' || v.getUint32(0) === 0x10000) {
    const base = sig === 'ttcf' ? v.getUint32(12) : 0; // a collection: its first font
    const n = v.getUint16(base + 4);
    for (let i = 0; i < n; i++) {
      const e = base + 12 + i * 16;
      if (tag(e) === 'name') name = new DataView(buf, v.getUint32(e + 8), v.getUint32(e + 12));
    }
  }
  if (!name) return null;
  const count = name.getUint16(2), strings = name.getUint16(4);
  let best = null, bestScore = -1;
  for (let i = 0; i < count; i++) {
    const r = 6 + i * 12;
    const platform = name.getUint16(r), lang = name.getUint16(r + 4), id = name.getUint16(r + 6);
    const len = name.getUint16(r + 8), off = strings + name.getUint16(r + 10);
    if ((id !== 1 && id !== 16) || (platform !== 3 && platform !== 1 && platform !== 0)) continue;
    let text = '';
    if (platform === 1) for (let k = 0; k < len; k++) text += String.fromCharCode(name.getUint8(off + k));
    else for (let k = 0; k + 1 < len; k += 2) text += String.fromCharCode(name.getUint16(off + k));
    text = text.replace(/[\u0000"]/g, '').trim(); if (!text) continue;
    // typographic family over family, Windows over Mac, English over other languages
    const score = (id === 16 ? 4 : 0) + (platform !== 1 ? 2 : 0) + (lang === 0x409 || lang === 0 ? 1 : 0);
    if (score > bestScore) { best = text; bestScore = score; }
  }
  return best;
}
async function addFontFiles(files) {
  const added = [];
  for (const file of files) {
    if (!/\.(ttf|otf|ttc|woff2?)$/i.test(file.name)) { toast(`“${file.name}” isn't a font file. Pick a .ttf, .otf, .ttc, .woff or .woff2 file.`, true); continue; }
    const data = await file.arrayBuffer();
    // the family name stored in the font, else the file's name
    let name = (await fontFileName(data).catch(() => null)) || file.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim() || 'My font';
    for (let n = 2; UserFonts.some(f => f.name === name) || FONT_GROUPS.some(([, l]) => l.includes(name)); n++) name = name.replace(/ \d+$/, '') + ' ' + n;
    try { const ff = new FontFace(name, data); await ff.load(); document.fonts.add(ff); }
    catch { toast(`“${file.name}” could not be read as a font.`, true); continue; }
    UserFonts.push({ name, data }); added.push(name);
  }
  if (!added.length) return [];
  try { await DB.putKv('fonts', UserFonts); }
  catch (e) { toast('The font works now, but could not be kept for next time: ' + e.message, true); }
  toast(added.length === 1 ? `Added “${added[0]}”. Pick it from a font list above.` : `Added ${added.length} fonts.`);
  return added;
}
async function removeUserFont(name) {
  const i = UserFonts.findIndex(f => f.name === name); if (i < 0) return;
  UserFonts.splice(i, 1);
  for (const ff of [...document.fonts]) if (ff.family.replace(/"/g, '') === name) document.fonts.delete(ff);
  await DB.putKv('fonts', UserFonts).catch(() => { });
  // settings that used it go back to their defaults
  const L = look(), back = {};
  for (const k of Object.keys(FONT_FALLBACK)) if (L[k] === name) back[k] = LOOK_DEFAULTS[k];
  if (Object.keys(back).length) { setLook(back); applyLook(); }
}

/* ------------------------------------------------------------------ */
/* Themes and colours                                                  */
/* ------------------------------------------------------------------ */
/* The themes' colours are in app.css ([data-theme=...]). Colours the user sets are kept per theme in
   look().colors[theme] = { '--paper': '#rrggbb', ... } and put on <html> inline (notes-tab.html does the same
   before the page draws, so there's no flash). */
const THEMES = [['light', 'Light'], ['sepia', 'Sepia'], ['dark', 'Dark'], ['navy', 'Navy']];
const COLOR_ROWS = [
  ['sheet', '--paper', 'Sheet background'], ['sheet', '--notes', 'Notes, symbols and numbers'],
  ['sheet', '--staff', 'Staff lines'], ['sheet', '--paper-ink', 'Labels and bar notes'],
  ['app', '--bg', 'Window background'], ['app', '--bar', 'Bars and panels'], ['app', '--ink', 'Text'],
  ['app', '--accent', 'Accent (buttons, selection)'], ['app', '--cursor', 'Play cursor'],
];
// worked out from the colours above when those are set (see applyColors)
const DERIVED_VARS = ['--panel', '--btn', '--item', '--item-hover', '--btn-hover', '--btn-ink', '--line', '--note-bg', '--note-line', '--blend', '--hl-a', '--hl-pa', '--ink-hl-a'];
const curTheme = () => document.documentElement.dataset.theme || 'dark';
const themeColors = (t = curTheme()) => look().colors?.[t] || {};
/* A theme's own value of a colour, read from the CSS through a hidden element that carries that theme. */
function themeDefault(t, v) {
  const p = (themeDefault.p ||= document.body.appendChild(h('div', { hidden: true })));
  p.dataset.theme = t;
  return getComputedStyle(p).getPropertyValue(v).trim();
}
/* Any CSS colour as [r, g, b, a] (0-255, alpha 0-1), and as #rrggbb for a colour picker. */
function rgbOf(c) {
  const ctx = (rgbOf.c ||= document.createElement('canvas').getContext('2d'));
  ctx.fillStyle = '#000'; ctx.fillStyle = c; const s = ctx.fillStyle;
  if (s[0] === '#') return [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16), 1];
  const m = s.match(/[\d.]+/g).map(Number); return [m[0], m[1], m[2], m[3] ?? 1];
}
const toHex = c => '#' + rgbOf(c).slice(0, 3).map(n => Math.round(n).toString(16).padStart(2, '0')).join('');
const isLight = c => { const [r, g, b] = rgbOf(c); return 0.299 * r + 0.587 * g + 0.114 * b > 140; };

/* The user's colours for this theme on <html>, and the colours that follow from them. */
function applyColors() {
  const root = document.documentElement.style, c = themeColors();
  for (const [, v] of COLOR_ROWS) root.removeProperty(v);
  for (const v of DERIVED_VARS) root.removeProperty(v);
  for (const [v, val] of Object.entries(c)) root.setProperty(v, val);
  const mix = (base, pct) => `color-mix(in srgb, var(${base}), var(--ink) ${pct}%)`;
  if (c['--bar']) {
    root.setProperty('--panel', c['--bar']);
    root.setProperty('--btn', mix('--bar', 8)); root.setProperty('--btn-hover', mix('--bar', 15));
    root.setProperty('--item', mix('--bar', 5)); root.setProperty('--item-hover', mix('--bar', 12));
    root.setProperty('--line', mix('--bar', 16));
  }
  if (c['--ink']) root.setProperty('--btn-ink', c['--ink']);
  if (c['--paper'] || c['--paper-ink']) {
    root.setProperty('--note-bg', 'color-mix(in srgb, var(--paper), var(--paper-ink) 8%)');
    root.setProperty('--note-line', 'color-mix(in srgb, var(--paper), var(--paper-ink) 22%)');
  }
  if (c['--paper']) {
    const light = isLight(c['--paper']);
    // highlights darken a light sheet and lighten a dark one
    root.setProperty('--blend', light ? 'multiply' : 'screen');
    for (const v of ['--hl-a', '--hl-pa', '--ink-hl-a']) root.setProperty(v, themeDefault(light ? 'light' : 'dark', v));
    // a light sheet in a dark theme (or the other way round): notes, staff lines and labels not set by hand
    // take the colours of a theme with a sheet like it, so they stay readable
    if (light !== isLight(themeDefault(curTheme(), '--paper')))
      for (const v of ['--notes', '--staff', '--paper-ink']) if (!c[v]) root.setProperty(v, themeDefault(light ? 'light' : 'dark', v));
  }
  applyHlOpacity(); // your own highlight opacity for this theme
}
/* Highlight opacity, per theme like the colours (look().hlOp[theme], in %). The slider sets the bar highlights;
   PDF highlight boxes and the highlighter pen keep their usual extra strength, in proportion. */
const HL_MIN = 10, HL_MAX = 80;
function hlDefaults(t = curTheme()) {
  const paper = themeColors(t)['--paper'], base = paper ? (isLight(paper) ? 'light' : 'dark') : t; // a sheet colour of your own: like a theme with that kind of sheet
  return { a: parseFloat(themeDefault(base, '--hl-a')), pa: parseFloat(themeDefault(base, '--hl-pa')), ink: parseFloat(themeDefault(base, '--ink-hl-a')) };
}
function hlVars(pct, t = curTheme()) {
  const d = hlDefaults(t);
  return { '--hl-a': pct + '%', '--hl-pa': Math.min(95, Math.round(pct * d.pa / d.a)) + '%', '--ink-hl-a': String(Math.min(0.95, +(d.ink * pct / d.a).toFixed(2))) };
}
const hlOpacity = (t = curTheme()) => look().hlOp?.[t] ?? null;
function applyHlOpacity(el = document.documentElement, t = curTheme()) {
  const v = hlOpacity(t); if (v == null) return;
  for (const [k, val] of Object.entries(hlVars(v, t))) el.style.setProperty(k, val);
}

/* The sheet's colours for alphaTab: the theme's (with the user's changes), or the plain light ones for a
   black-and-white print. Takes effect at the next render. */
function setSheetColors(plain = false) {
  if (!S.api) return;
  const res = S.api.settings.display.resources, Color = alphaTab.model.Color;
  const get = v => plain ? themeDefault('light', v) : getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  const col = (c, alpha = 1) => { const [r, g, b, a] = rgbOf(c); return new Color(r, g, b, Math.round(a * alpha * 255)); };
  const notes = get('--notes');
  res.mainGlyphColor = col(notes); res.scoreInfoColor = col(notes); res.barSeparatorColor = col(notes);
  res.secondaryGlyphColor = col(notes, 0.4);
  res.staffLineColor = col(get('--staff'));
  res.barNumberColor = col(get('--paper-ink')); // handwritten, like the labels
}

/* alphaTab's own fonts, as it starts with them, so sizes are always worked out from those */
let lookBase = null;
function snapshotFonts(res) {
  const keep = f => ({ size: f.size, style: f.style, weight: f.weight });
  lookBase = { el: new Map() };
  for (const k of ['tablatureFont', 'graceFont', 'numberedNotationFont', 'numberedNotationGraceFont', 'effectFont', 'fingeringFont', 'inlineFingeringFont']) lookBase[k] = keep(res[k]);
  for (const [k, f] of res.elementFonts) lookBase.el.set(k, keep(f));
}

/* Put the settings into effect: CSS variables for the app and the overlay, alphaTab fonts and spacing. */
let lookTimer = 0;
function applyLook(rerender = true) {
  const L = look(), root = document.documentElement.style;
  applyColors();
  root.setProperty('--font', `${cssFamily(L.ui, 'ui')}, system-ui, -apple-system, Roboto`);
  root.setProperty('--hand', cssFamily(L.hand, 'hand'));
  root.setProperty('--lsz', L.labelSize / 100);
  root.setProperty('--nsz', L.noteSize / 100);
  root.setProperty('--ui-zoom', L.uiSize / 100);
  if (!S.api) return;
  const at = alphaTab, d = S.api.settings.display, res = d.resources;
  if (!lookBase) snapshotFonts(res);
  const font = (b, name, kind, pct = 100) => at.model.Font.withFamilyList([name, FONT_FALLBACK[kind]], b.size * pct / 100, b.style, b.weight);
  res.tablatureFont = font(lookBase.tablatureFont, L.tab, 'tab', L.tabSize);
  res.graceFont = font(lookBase.graceFont, L.tab, 'tab', L.tabSize);
  res.numberedNotationFont = font(lookBase.numberedNotationFont, L.jianpu, 'jianpu', L.jianpuSize);
  res.numberedNotationGraceFont = font(lookBase.numberedNotationGraceFont, L.jianpu, 'jianpu', L.jianpuSize);
  for (const k of ['effectFont', 'fingeringFont', 'inlineFingeringFont']) res[k] = font(lookBase[k], L.text, 'text');
  for (const [k, b] of lookBase.el) res.elementFonts.set(k, font(b, L.text, 'text'));
  // bar numbers are handwritten like the labels, a bit larger than alphaTab's
  res.barNumberFont = at.model.Font.withFamilyList([L.hand, 'cursive'], 15, 0 /* plain */, 0 /* regular */);
  d.stretchForce = L.noteSpace / 100;
  d.barsPerRow = L.barsPerRow > 0 ? L.barsPerRow : -1;
  if (!S.printOpts) setSheetColors(); // (a print sets its own while it is being prepared)
  S.api.updateSettings();
  if (!rerender) return;
  if (S.kind === 'tab' && S.song) { ensureLabelSpace(false); drawOverlay(); }
  // fonts first (a font not used yet may still be loading), then one redraw for a burst of changes
  clearTimeout(lookTimer);
  lookTimer = setTimeout(async () => {
    await Promise.all([L.hand, L.tab, L.jianpu, L.text].map(n => document.fonts.load(`16px "${n}"`).catch(() => { })));
    if (S.kind === 'tab' && S.score) S.api.render();
  }, 120);
}

/* ------------------------------------------------------------------ */
/* The Settings pane                                                   */
/* ------------------------------------------------------------------ */
const FONT_ROWS = [
  ['hand', 'Labels and bar notes', '1 3 5 · slow here, 12'],
  ['tab', 'Tab numbers', '0 2 3 5 7 10 12'],
  ['jianpu', 'Jianpu numbers', '1 2 3 5 6 7 · 简谱'],
  ['text', 'Title, lyrics and text', '菊花台 · Moderato · Am'],
  ['ui', 'App buttons and menus', 'Play · Loop · Speed'],
];
const SIZE_ROWS = [
  ['labelSize', 'Labels', 70, 200, 5],
  ['noteSize', 'Bar notes', 70, 200, 5],
  ['tabSize', 'Tab numbers', 70, 200, 5],
  ['jianpuSize', 'Jianpu numbers', 70, 200, 5],
  ['uiSize', 'App buttons and menus', 80, 150, 5],
];

/* A yes/no question in place of a row (a confirm window would close the ? window this pane is in). */
function askHere(row, text, yes, onYes) {
  const keep = [...row.childNodes];
  const back = () => row.replaceChildren(...keep);
  row.replaceChildren(h('span', { class: 'small' }, text),
    h('button', { class: 'btn primary', onclick: () => { back(); onYes(); } }, yes),
    h('button', { class: 'btn', onclick: back }, 'Cancel'));
}

function settingsPane() {
  // a topic list beside the settings, like the Guide (topicList is in guide.js)
  const nav = h('nav', { class: 'guide-nav' }), body = h('div', { class: 'settings-body' });
  const pane = h('div', { class: 'help-pane settings-pane' }, nav, body);
  const topics = topicList(nav, body);
  const build = () => {
    const L = look(), pdf = S.kind === 'pdf', y = body.scrollTop;
    body.innerHTML = '';
    // one row of a settings grid; rows only for the tab / score sheet are left out while a PDF is open
    const row = (sheetOnly, ...els) => h('div', { class: 'set-row', hidden: sheetOnly && pdf }, ...els);

    // ---- Theme and colours (colours are kept per theme)
    const choice = themeChoice();
    const themes = h('div', { class: 'theme-seg' },
      h('button', { 'data-t': 'auto', class: choice === 'auto' ? 'on' : '', title: 'Light by day, dark at night: follows your computer’s light / dark setting', onclick: () => setTheme('auto') },
        h('span', { class: 'sw auto', style: `--a:${themeDefault('light', '--paper')};--b:${themeDefault(nightTheme(), '--paper')};color:${themeDefault('light', '--notes')}` }, '♪'), 'Auto'),
      THEMES.map(([t, label]) =>
        h('button', { 'data-t': t, class: t === choice ? 'on' : '', onclick: () => setTheme(t) },
          h('span', { class: 'sw', style: `background:${themeDefault(t, '--paper')};color:${themeDefault(t, '--notes')}` }, '♪'), label)));
    const night = h('select', { 'aria-label': 'Theme at night' }, h('option', { value: 'dark' }, 'Dark'), h('option', { value: 'navy' }, 'Navy'));
    night.value = nightTheme();
    night.onchange = () => { setNightTheme(night.value); build(); };
    const autoRow = choice === 'auto' ? h('div', { class: 'set-auto small' }, 'Auto uses Light by day and ', night, ' at night, following your computer’s setting.') : '';
    const setColor = (v, val) => {
      const all = { ...(look().colors || {}) }, t = curTheme(), c = { ...(all[t] || {}) };
      if (val) c[v] = val; else delete c[v];
      all[t] = c; setLook({ colors: all }); applyLook(); build();
    };
    const colors = h('div', { class: 'set-grid' });
    let group = null;
    for (const [g, v, label] of COLOR_ROWS) {
      if (g !== group) { group = g; colors.append(h('div', { class: 'set-sub', hidden: g === 'sheet' && pdf }, g === 'sheet' ? 'Sheet' : 'App')); }
      const custom = themeColors()[v], cur = toHex(custom || getComputedStyle(document.documentElement).getPropertyValue(v).trim());
      const inp = h('input', { type: 'color', value: cur, 'aria-label': label });
      const code = h('code', {}, cur);
      // the colour shows at once; the sheet is redrawn in it when the picker closes
      inp.oninput = () => { code.textContent = inp.value; document.documentElement.style.setProperty(v, inp.value); };
      inp.onchange = () => setColor(v, inp.value);
      const undo = h('button', { class: 'undo', hidden: !custom, title: 'Go back to this theme’s own colour', onclick: () => setColor(v, null) }, 'use theme colour');
      colors.append(row(g === 'sheet', h('label', { class: 'set-l' }, label), h('span', { class: 'set-color' }, inp, code, undo), h('span')));
    }
    // highlight opacity: shows at once while the slider moves, saved for this theme when let go
    const hlOwn = hlOpacity(), hlDef = Math.round(hlDefaults().a), hlVal = hlOwn ?? hlDef;
    const setHl = v => { const all = { ...(look().hlOp || {}) }; if (v == null) delete all[curTheme()]; else all[curTheme()] = v; setLook({ hlOp: all }); applyColors(); build(); };
    const hlOut = h('span', { class: 'set-v' }, hlVal + '%');
    const hlRange = h('input', { type: 'range', min: HL_MIN, max: HL_MAX, step: 1, value: Math.min(HL_MAX, Math.max(HL_MIN, hlVal)), 'aria-label': 'Highlight opacity' });
    hlRange.oninput = () => { hlOut.textContent = hlRange.value + '%'; for (const [k, val] of Object.entries(hlVars(+hlRange.value))) document.documentElement.style.setProperty(k, val); };
    hlRange.onchange = () => setHl(+hlRange.value);
    const hlUndo = h('button', { class: 'undo', hidden: hlOwn == null, title: `Go back to this theme’s own opacity (${hlDef}%)`, onclick: () => setHl(null) }, 'use theme value');
    const hlPreview = h('span', { class: 'hl-pv', title: 'How highlights look on the sheet' },
      COLORS.map(c => h('span', { style: `background:color-mix(in srgb,${c.c} var(--hl-a),transparent)` }, '♪')));
    const hlGrid = h('div', { class: 'set-grid sliders' },
      h('div', { class: 'set-sub' }, 'Highlights'),
      row(false, h('label', { class: 'set-l', title: 'Bar highlights, PDF highlight boxes, prints and the highlighter pen' }, 'Highlight opacity'), hlRange, h('span', { class: 'set-color' }, hlOut, hlUndo)),
      row(false, h('span', { class: 'set-l small muted' }, 'Preview'), hlPreview, h('span')));
    const themeName = THEMES.find(([t]) => t === curTheme())?.[1] || '';
    const colorNote = choice === 'auto'
      ? `Auto is showing the ${themeName} theme now. Colours and highlight opacity you change here are for ${themeName} only; each theme keeps its own.`
      : `Colours and highlight opacity you change here are for the ${themeName} theme only; each theme keeps its own.`;

    // ---- Fonts
    const fontSelect = (kind) => {
      const sel = h('select', { class: 'set-font', 'aria-label': kind });
      const add = (parent, name, extra = '') => parent.append(h('option', { value: name, style: `font-family:${cssFamily(name, kind)}` }, name + extra));
      if (UserFonts.length) { const g = h('optgroup', { label: 'Your fonts' }); UserFonts.forEach(f => add(g, f.name)); sel.append(g); }
      for (const [label, names] of FONT_GROUPS) {
        const have = names.filter(fontInstalled); if (!have.length) continue;
        const g = h('optgroup', { label }); have.forEach(n => add(g, n, n === LOOK_DEFAULTS[kind] ? ' (default)' : '')); sel.append(g);
      }
      if (![...sel.options].some(o => o.value === L[kind])) add(sel, L[kind], ' (not on this computer)');
      sel.value = L[kind];
      return sel;
    };
    const fonts = h('div', { class: 'set-grid' });
    for (const [kind, label, sample] of FONT_ROWS) {
      const sel = fontSelect(kind);
      const pv = h('span', { class: 'set-pv', style: `font-family:${cssFamily(L[kind], kind)}` }, sample);
      sel.onchange = () => { setLook({ [kind]: sel.value }); pv.style.fontFamily = cssFamily(sel.value, kind); applyLook(); };
      fonts.append(row(kind !== 'ui', h('label', { class: 'set-l' }, label), sel, pv));
    }
    const music = h('select', { 'aria-label': 'Music symbols' },
      h('option', { value: 'petaluma' }, 'Petaluma (handwritten, default)'), h('option', { value: 'bravura' }, 'Bravura (printed)'));
    music.value = L.music;
    music.onchange = () => {
      setLook({ music: music.value });
      toast('Switching the music symbols: the page reloads…');
      setTimeout(() => location.reload(), 700);
    };
    fonts.append(row(true, h('label', { class: 'set-l' }, 'Music symbols'), music, h('span', { class: 'set-pv muted small' }, 'notes, clefs, rests (the page reloads)')));

    const input = h('input', { type: 'file', accept: '.ttf,.otf,.ttc,.woff,.woff2', multiple: true, hidden: true });
    input.onchange = async () => { const files = [...input.files]; input.value = ''; if ((await addFontFiles(files)).length) build(); };
    const mine = h('div', { class: 'set-mine' },
      UserFonts.map(f => h('span', { class: 'set-chip' }, h('span', { style: `font-family:"${f.name}"` }, f.name),
        h('button', { class: 'x', title: `Remove “${f.name}”`, onclick: e => askHere(e.currentTarget.parentNode,
          `Remove “${f.name}”? Settings that use it go back to their default font.`, 'Remove', async () => { await removeUserFont(f.name); build(); }) }, '×'))),
      h('button', { class: 'btn', onclick: () => input.click() }, '+ Add font file…'),
      h('span', { class: 'small muted' }, '.ttf .otf .ttc .woff .woff2, kept in this browser'), input);

    // ---- Sizes and spacing (sliders show their value as they move; the sheet redraws when let go)
    const slider = (key, label, min, max, step, fmt, onSet) => {
      const v = key === 'zoom' ? (S.kind === 'pdf' ? Prefs.get('pdfZoom', 100) : Prefs.get('zoom', 115)) : key === 'lineSpace' ? Prefs.get('lineSpace', 0) : L[key];
      const out = h('span', { class: 'set-v' }, fmt(v));
      const r = h('input', { type: 'range', min, max, step, value: v, 'aria-label': label });
      r.oninput = () => { out.textContent = fmt(+r.value); if (onSet.live) onSet.live(+r.value); };
      r.onchange = () => onSet(+r.value);
      return [h('label', { class: 'set-l' }, label), r, out];
    };
    const pct = v => v + '%';
    const lookSlider = (key, label, min, max, step) => {
      const set = v => { setLook({ [key]: v }); applyLook(); };
      // labels, bar notes and the app's own size follow the slider at once (they are only CSS)
      const css = { labelSize: '--lsz', noteSize: '--nsz', uiSize: '--ui-zoom' }[key];
      if (css) set.live = v => document.documentElement.style.setProperty(css, v / 100);
      return slider(key, label, min, max, step, pct, set);
    };
    const sizes = h('div', { class: 'set-grid sliders' },
      row(false, ...slider('zoom', pdf ? 'Whole page (zoom)' : 'Whole sheet (zoom)', 50, 200, 10, pct, v => setZoom(v))),
      ...SIZE_ROWS.map(([k, label, min, max, step]) => row(k !== 'uiSize', ...lookSlider(k, label, min, max, step))));
    const bars = h('select', { 'aria-label': 'Bars per line' },
      h('option', { value: 0 }, 'Auto (fit the width)'), [1, 2, 3, 4, 5, 6, 8].map(n => h('option', { value: n }, n + (n === 1 ? ' bar' : ' bars'))));
    bars.value = L.barsPerRow;
    bars.onchange = () => { setLook({ barsPerRow: +bars.value }); applyLook(); };
    const spacing = h('div', { class: 'set-grid sliders' },
      row(true, ...slider('lineSpace', 'Space between lines', 0, SPACE_MAX, 1, v => v ? '+' + v : 'Normal', v => setLineSpace(v))),
      row(true, ...lookSlider('noteSpace', 'Space between notes', 60, 200, 10)),
      row(true, h('label', { class: 'set-l' }, 'Bars per line'), bars, h('span')));

    const reset = h('button', { class: 'btn', onclick: () => askHere(reset.parentNode,
      'Put all colours, fonts, sizes and spacing back to how they started (the theme stays)? Font files you added are kept.', 'Reset', () => {
      const reload = look().music !== LOOK_DEFAULTS.music;
      Prefs.set('look', {}); setLineSpace(0);
      if (pdf) { Prefs.set('zoom', 115); setZoom(100); } else setZoom(115);
      applyLook(); build();
      if (reload) { toast('The page reloads for the music symbols…'); setTimeout(() => location.reload(), 700); }
    }) }, 'Reset to defaults');

    const section = (title, ...kids) => h('section', {}, h('h4', { class: 'vhead' }, title), ...kids);
    const secs = [
      ['colors', 'Theme and colours', section('Theme and colours', themes, autoRow, h('p', { class: 'small muted set-note' }, colorNote), colors, hlGrid)],
      ['fonts', 'Fonts', section('Fonts', fonts, mine)],
      ['sizes', 'Sizes', section('Sizes', sizes)],
      ...(pdf ? [] : [['spacing', 'Spacing', section('Spacing', spacing)]]),
    ];
    body.append(
      pdf ? h('p', { class: 'small muted set-note' }, 'A PDF is open, so only the settings for the app, the theme and the page zoom are shown. The colours, fonts, sizes and spacing for tabs and scores are here when one of those is open.') : '',
      ...secs.map(s => s[2]),
      h('div', { class: 'set-foot' }, h('span', { class: 'small muted' }, 'These settings are for every song, in this browser.'), reset));
    topics.set(secs);
    body.scrollTop = y; topics.onScroll();
  };
  build();
  // the theme can change while this is open (View, or Auto following the computer)
  const onTheme = () => { if (pane.isConnected) build(); else document.removeEventListener('tp-theme', onTheme); };
  document.addEventListener('tp-theme', onTheme);
  pane.refresh = topics.onScroll;
  return pane;
}
