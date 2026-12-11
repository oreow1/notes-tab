/* notes-tab: the web link works offline and installs as an app (sw.js keeps the copy). Only on http(s): opened
   from the folder (file://), the app is on disk already and none of this runs.
   Plain script (no build step); shares the page's globals with the other files, see core.js. */
'use strict';

{
  const web = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  // the install details (name, icon); added here, as a page opened from disk can't read it and would log an error
  if (web) document.head.append(Object.assign(document.createElement('link'), { rel: 'manifest', href: 'manifest.webmanifest' }));
  if (web && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready).then(async () => {
      if (Prefs.get('offlineReady', false)) return;
      // the copy is complete once the page and the engine are in it (the service worker saves everything at once)
      const c = await caches.open('notes-tab-v1');
      if (await c.match('notes-tab.html') && await c.match('lib/alphatab-src.js') && await c.match('app/boot.js')) {
        Prefs.set('offlineReady', true);
        toast('Saved for offline use: this link now opens without internet');
      }
    }).catch(e => console.warn('Offline copy not saved:', e));
  }

  // View -> Install as app…: shown only while the browser offers to install (Chrome and Edge, on the web link,
  // and not already installed)
  let offer = null;
  const row = () => document.getElementById('installRow');
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); offer = e; row()?.removeAttribute('hidden'); });
  addEventListener('appinstalled', () => { offer = null; row()?.setAttribute('hidden', ''); toast('Installed: notes-tab now opens in its own window, also without internet'); });
  addEventListener('DOMContentLoaded', () => {
    const b = document.getElementById('btnInstall');
    if (b) b.onclick = async () => {
      if (!offer) return;
      offer.prompt();
      const { outcome } = await offer.userChoice;
      if (outcome === 'accepted') { offer = null; row()?.setAttribute('hidden', ''); }
    };
  });
}
