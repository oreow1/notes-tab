/* notes-tab: offline copy of the app for the web link (GitHub Pages). Not used when the page is opened from the
   folder (file://), where everything is on disk anyway.

   - The first visit saves every file the app needs, the PDF reader included (about 9 MB; the optional soundfont
     in sounds/ is picked by hand, so it isn't saved).
   - Online, every file still comes from the site (the browser's own cache keeps that quick), so a new version is
     used as soon as it is published and nothing has to be bumped by hand; each file fetched replaces its saved
     copy.
   - Offline (or when the site can't be reached), the saved copy is used.
   Songs, recordings and settings are not files: they stay in the browser's own storage, as before. */
'use strict';

const CACHE = 'notes-tab-v1';
const FILES = [
  './', 'index.html', 'notes-tab.html', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png',
  'app/app.css',
  'app/core.js', 'app/practice.js', 'app/metronome.js', 'app/app.js', 'app/fingering.js', 'app/noteedit.js', 'app/steady.js',
  'app/editdock.js', 'app/structure.js', 'app/jianpu.js', 'app/align.js', 'app/recordings.js', 'app/library.js',
  'app/print.js', 'app/pdf.js', 'app/settings.js', 'app/guide.js', 'app/draw.js', 'app/offline.js', 'app/boot.js',
  'lib/alphatab-src.js', 'lib/soundfont.js', 'lib/bravura.js', 'lib/petaluma-script.js', 'lib/petaluma-music.js',
  'lib/pdf.js', 'lib/pdf.worker.js', 'lib/pdf-assets.js',
  'samples/Test Groove (sample).gp',
];

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    // one by one, fresh from the site, so one missing file can't stop the rest from being saved
    await Promise.all(FILES.map(async f => {
      try { const r = await fetch(f, { cache: 'reload' }); if (r.ok) await c.put(f, r); } catch { /* saved on a later visit */ }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    try {
      const r = await fetch(req);
      if (r.ok && r.type === 'basic') c.put(req, r.clone());
      return r;
    } catch (err) {
      // offline: the saved copy (a page address may carry ?song=... or #...)
      const hit = await c.match(req, { ignoreSearch: req.mode === 'navigate' });
      if (hit) return hit;
      if (req.mode === 'navigate') { const page = await c.match('notes-tab.html'); if (page) return page; }
      throw err;
    }
  })());
});
