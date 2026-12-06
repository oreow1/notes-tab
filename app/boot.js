/* notes-tab: boot. Runs last, once every other file has defined its parts.
   Plain script (no build step); shares the page's globals with the other files, see core.js. */
'use strict';

/* ------------------------------------------------------------------ */
/* Boot: load alphaTab from the embedded source (works from file://)   */
/* ------------------------------------------------------------------ */
const AT_URL = URL.createObjectURL(new Blob([window.TP_ALPHATAB_SRC], { type: 'application/javascript' }));
delete window.TP_ALPHATAB_SRC;
{
  // Browsers block workers from loading file:// scripts, so every worker alphaTab
  // creates is started straight from the in-memory copy of the library.
  const NativeWorker = window.Worker;
  window.Worker = class extends NativeWorker { constructor() { super(AT_URL); } };
}
const atScript = document.createElement('script');
atScript.src = AT_URL;
atScript.onload = () => init().catch(e => { console.error(e); toast('Startup failed: ' + e.message, true); });
atScript.onerror = () => toast('Could not start the tab engine.', true);
document.head.append(atScript);
