/* notes-tab: library and backup.
   Plain script (no build step); shares the page's globals with the other files, see core.js. */
'use strict';

/* ------------------------------------------------------------------ */
/* Library drawer + backup                                             */
/* ------------------------------------------------------------------ */
async function refreshLibrary() {
  if (!DB.db) { S.songs = []; return; }
  S.songs = (await DB.allSongs().catch(() => [])).sort((a, b) => (b.opened || 0) - (a.opened || 0));
  refreshLibraryList(); renderWelcome();
}
function refreshLibraryList() {
  const list = $('#libList'); if (!list) return;
  const q = $('#libSearch').value.trim().toLowerCase();
  // keep the open song's live copy in the list
  if (S.song) { const k = S.songs.findIndex(s => s.id === S.song.id); if (k >= 0) S.songs[k] = S.song; }
  const songs = S.songs.filter(s => !q || (s.title + ' ' + s.artist + ' ' + s.fileName).toLowerCase().includes(q));
  list.innerHTML = '';
  if (!S.songs.length) { list.append(h('p', { class: 'muted small' }, 'No songs yet. Open a Guitar Pro file or a PDF score and it will be kept here.')); return; }
  if (!songs.length) { list.append(h('p', { class: 'muted small' }, 'No match.')); return; }
  for (const s of songs) {
    const badges = [];
    if (s.kind === 'pdf') badges.push('PDF');
    if (s.boxes?.length) badges.push(`▮ ${s.boxes.length}`);
    if (s.notes?.length) badges.push(`✎ ${s.notes.length}`);
    if (s.sections?.length) badges.push(`⧉ ${s.sections.length}`);
    const nRec = s.recordings ? s.recordings.length : s.audioName ? 1 : 0;
    if (nRec) badges.push(nRec > 1 ? `♫ ${nRec} recordings` : '♫ recording');
    list.append(h('div', { class: 'lib-item' + (S.song?.id === s.id ? ' cur' : ''), onclick: () => openSongById(s.id) },
      h('div', { class: 'grow' }, h('div', { class: 't' }, s.title), h('div', { class: 'a' }, s.artist || s.fileName),
        badges.length ? h('div', { class: 'badges' }, badges.map(b => h('span', {}, b))) : null),
      h('button', { class: 'mini', title: 'Delete from library', onclick: async e => {
        e.stopPropagation();
        if (!await confirmBox('Delete song?', `Delete “${s.title}” from your library, with its notes, sections and recording? This can't be undone (unless you exported a backup).`)) return;
        await DB.delSong(s.id); await DB.delAudio(s.id).catch(() => { });
        for (const r of s.recordings || []) await DB.delAudio(r.key).catch(() => { });
        if (S.song?.id === s.id) closeSong();
        await refreshLibrary();
        openDrawer();
      } }, '✕')));
  }
}
function openDrawer() { refreshLibraryList(); $('#drawer').hidden = false; $('#drawerBack').hidden = false; setTimeout(() => $('#libSearch').focus(), 30); }
function closeDrawer() { $('#drawer').hidden = true; $('#drawerBack').hidden = true; }

async function exportBackup() {
  const withAudio = $('#exportAudio').checked;
  const songs = await DB.allSongs();
  const out = { app: 'tab-player', version: 1, exported: new Date().toISOString(), colorLabels: S.colorLabels, songs: [] };
  for (const s of songs) {
    const o = { ...s, file: bytesToB64(new Uint8Array(s.file)) };
    const pack = a => ({ name: a.name, type: a.type, data: bytesToB64(new Uint8Array(a.data)) });
    if (withAudio && s.recordings?.length) {
      o.audios = [];
      for (const r of s.recordings) { const a = await DB.getAudio(r.key).catch(() => null); if (a) o.audios.push({ key: r.key, ...pack(a) }); }
    } else if (withAudio && s.audioName) { const a = await DB.getAudio(s.id); if (a) o.audio = pack(a); }
    out.songs.push(o);
  }
  const blob = new Blob([JSON.stringify(out)], { type: 'application/json' });
  const link = h('a', { href: URL.createObjectURL(blob), download: `tab-player-backup-${new Date().toISOString().slice(0, 10)}.json` });
  document.body.append(link); link.click(); link.remove();
  toast(`Exported ${songs.length} song${songs.length === 1 ? '' : 's'}`);
}
/* A labels file ({app:'tab-player', kind:'labels', title, track, fingers, notes}) adds fingering labels and bar notes
   to the song with that title already in the library. Nothing else changes, and labels or notes already there are kept. */
async function importLabels(data) {
  // alphaTab turns spaces in MusicXML titles into non-breaking spaces, so compare those as plain spaces
  const norm = s => (s || '').replace(/ /g, ' ').trim().toLowerCase();
  let rec = S.song && S.kind === 'tab' && norm(S.song.title) === norm(data.title) ? S.song : null;
  if (!rec) {
    const meta = S.songs.find(s => s.kind !== 'pdf' && norm(s.title) === norm(data.title));
    rec = meta ? await DB.getSong(meta.id).catch(() => null) : null;
  }
  if (!rec) { toast(`Open “${data.title}” first, then drop the labels file again.`, true); return; }
  rec.fingers ??= []; rec.notes ??= [];
  // "jianpu": "add" / "only" switches the jianpu line on, unless the song already has its own choice
  if (JIANPU_MODES.includes(data.jianpu) && !rec.prefs?.jianpu) rec.prefs = { ...rec.prefs, jianpu: data.jianpu };
  if (typeof data.joinRests === 'boolean' && rec.prefs?.joinRests == null) rec.prefs = { ...rec.prefs, joinRests: data.joinRests };
  const track = data.track ?? 0;
  let added = 0, keptF = 0, addedN = 0, keptN = 0;
  for (const f of data.fingers || []) {
    const k = { track, staff: f.staff ?? 0, bar: f.bar, voice: f.voice ?? 0, beat: f.beat, string: f.string ?? null };
    if (f.pitch != null) k.pitch = f.pitch;
    if (rec.fingers.some(x => sameNote(x, k))) { keptF++; continue; }
    rec.fingers.push({ id: uid(), ...k, text: String(f.text) }); added++;
  }
  for (const n of data.notes || []) {
    if (rec.notes.some(x => x.bar === n.bar)) { keptN++; continue; }
    rec.notes.push({ id: uid(), bar: n.bar, text: String(n.text) }); addedN++;
  }
  rec.notes.sort((a, b) => a.bar - b.bar);
  if (rec === S.song) { saveSong(); applyStaveProfile(); renderPanel(); drawOverlay(); ensureLabelSpace(); }
  else { rec.modified = Date.now(); await DB.putSong(rec); await refreshLibrary(); }
  const kept = keptF + keptN ? ` (kept ${keptF + keptN} you already had there)` : '';
  toast(`Added ${added} fingering label${added === 1 ? '' : 's'} and ${addedN} bar note${addedN === 1 ? '' : 's'} to “${rec.title}”${kept}`);
}
async function importBackup(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { toast('That backup file could not be read.', true); return; }
  if (data?.app === 'tab-player' && data.kind === 'labels') {
    try { await importLabels(data); } catch (e) { console.error(e); toast('The labels could not be saved: ' + e.message, true); }
    return;
  }
  if (data?.app !== 'tab-player' || !Array.isArray(data.songs)) { toast('That is not a notes-tab backup.', true); return; }
  let n = 0, kept = 0;
  for (const s of data.songs) {
    const { audio, audios, ...rest } = s;
    const existing = await DB.getSong(s.id).catch(() => null);
    // keep whichever copy was changed most recently
    if (existing && (existing.modified || existing.opened || 0) > (rest.modified || rest.opened || 0)) { kept++; continue; }
    rest.file = b64ToBytes(s.file).buffer;
    const unpack = a => ({ name: a.name, type: a.type, data: b64ToBytes(a.data).buffer });
    if (audio) await DB.putAudio(s.id, unpack(audio));
    for (const a of audios || []) await DB.putAudio(a.key, unpack(a));
    // recordings whose audio is neither in the backup nor already here are dropped
    if (rest.recordings) {
      const have = [];
      for (const r of rest.recordings) if (await DB.getAudio(r.key).catch(() => null)) have.push(r);
      rest.recordings = have;
      const cur = have.find(r => r.id === rest.recId) || have[0] || null;
      useRecording(rest, cur);
      if (!cur) rest.prefs = { ...rest.prefs, source: 'synth' };
    } else if (rest.audioName && !(await DB.getAudio(s.id).catch(() => null))) {
      rest.audioName = null; rest.sync = emptySync(); rest.prefs = { ...rest.prefs, source: 'synth' };
    }
    await DB.putSong(rest); n++;
  }
  if (Array.isArray(data.colorLabels)) { S.colorLabels = data.colorLabels; Prefs.set('colorLabels', S.colorLabels); renderSwatchesAndLegend(); }
  await refreshLibrary();
  toast(`Imported ${n} song${n === 1 ? '' : 's'}` + (kept ? ` · kept ${kept} newer cop${kept === 1 ? 'y' : 'ies'} already in your library` : ''));
  if (S.song) { const fresh = await DB.getSong(S.song.id); if (fresh) openSong(fresh); }
}
