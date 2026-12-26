/* notes-tab: the ? window (Guide + Keyboard shortcuts + Settings, which is in settings.js).
   Plain script (no build step); shares the page's globals with the other files, see core.js.
   The guide is one scrolling page; the topic list beside it jumps to a topic and marks the one in view. */
'use strict';

const GUIDE = [
  ['start', 'Open a song', `
    <ol>
      <li>Drag a Guitar Pro file (<code>.gp</code> <code>.gp5</code> <code>.gpx</code> …), a MusicXML file or a PDF score onto the window, or press <b>Open file</b> in the Library or on the start screen (<kbd>Ctrl+O</kbd>).</li>
      <li>Every song you open is kept in the <b>☰ Library</b> (top left) with its notes, sections, highlights, loop, mixer, speed and recording. Click a song there to open it again.</li>
      <li>A song with several instruments: pick the part to show from the track list in the top bar.</li>
    </ol>
    <p class="g-tip">New here? Open <code>samples\\Test Groove (sample).gp</code> to try things out.</p>`],

  ['play', 'Play and change the speed', `
    <ol>
      <li>Press <b>▶</b> or <kbd>Space</kbd> to play and pause. <b>⏮</b> or <kbd>Home</kbd> goes back to the start.</li>
      <li>Click a bar to start playing from there.</li>
      <li><b>Speed</b> (bottom bar) slows it down or speeds it up; <kbd>[</kbd> and <kbd>]</kbd> change it by 5%. It also shows the tempo you hear (♩=53), as does <b>Metronome</b>. To practise at a set tempo, open Speed and type it in the <b>♩ BPM</b> box.</li>
      <li>The <b>part button</b> (top bar, e.g. <b>Bass · 4-string ▾</b>): click a part to show it; <b>M</b> / <b>S</b> and the sliders mute, solo or turn down each instrument, or play only the part you're learning.</li>
    </ol>`],

  ['loop', 'Loop a hard part', `
    <ol>
      <li>Drag across the bars you want (or click one bar). A toolbar appears just above them.</li>
      <li>Press <b>⟲ Loop</b> there, or <kbd>L</kbd>. With nothing selected, Loop repeats the whole song.</li>
      <li>Turn on <b>Count-in</b> (<kbd>C</kbd>) for one bar of clicks before playing and before every repeat, and <b>Metronome</b> (<kbd>M</kbd>) for a click on every beat.</li>
      <li>Start slow with <b>Speed</b>, then raise it as it gets easier.</li>
    </ol>
    <p class="g-tip">While Loop is on, dragging across bars loops those bars instead. The loop is saved with the song.</p>
    <p class="g-tip">The <b>Metronome</b> button opens its menu (<kbd>M</kbd> just turns it on and off): the click sound (Beep, Woodblock, Click, Cowbell or Hi-hat), a louder first beat of each bar, clicks between the beats (eighths or triplets) for slow practice, and how loud the metronome and the count-in are. These are the same for every song. The music's own volume is in the <b>Part ▾</b> menu (top bar), or for a PDF score's recording in <b>Sound ▾</b>.</p>
    <p class="g-tip">To hear only the clicks while the cursor moves through the tab, pick <b>Metronome</b> in the <b>Sound ▾</b> menu. It keeps the tab's tempo; Speed, Loop and Count-in still work. Pick <b>Synth</b> or a recording to hear the music again.</p>
    <p class="g-tip">For a plain metronome, open the <b>Metronome</b> menu and choose <b>On its own</b>: set the tempo (or tap it) and the beats per bar, then press <b>▶ Start</b>. It works without a song too. <b>⇱ Float</b> puts it in a small window with beat lights that stays over the sheet; drag it by its top edge. <kbd>Space</kbd> or <b>■ Stop</b> stops it. Playing the song stops it too, and starting it pauses the song.</p>`],

  ['mark', 'Notes, highlights and sections', `
    <ol>
      <li>Select one or more bars, then use the toolbar above them:
        <ul>
          <li><b>✎ Note</b> (<kbd>N</kbd>): a note that shows under the bar in handwriting. Click it later to edit it, or drag it anywhere: it stays with its bar. Double-click puts it back under the bar.</li>
          <li><b>⧉ Section</b>: name the bars (e.g. “Verse 1”). Click the section's label later to loop it.</li>
          <li>A <b>colour</b>: highlight the bars, e.g. red for “Hard”.</li>
        </ul></li>
      <li>The <b>Panel</b> on the right lists your sections and notes; click one to jump there.</li>
      <li>Rename the highlight colours in the panel (e.g. “Hard”, “Got it”).</li>
    </ol>
    <p class="g-tip"><kbd>Esc</kbd> clears the selection.</p>`],

  ['view', 'Change what you see', `
    <p>Everything here is in <b>View ▾</b> (top bar).</p>
    <ul>
      <li><b>Staff (this song)</b>: Tab, Both or Notation (<kbd>T</kbd>). Each song remembers its own; <b>Default for new songs</b> sets the rest. A part with no tab (e.g. an erhu or violin score) always shows as notation.</li>
      <li><b>Play cursor</b> (<kbd>B</kbd>): a line on the note being played, a tint on the whole bar, or nothing.</li>
      <li><b>Follow cursor</b> (<kbd>F</kbd>): scroll the sheet along with playback.</li>
      <li><b>Labels &amp; bar notes</b>: show or hide your fingering labels and notes.</li>
      <li><b>Zoom</b>, <b>Space between lines</b> and <b>Theme</b>: Light, Sepia, Dark or Navy, or <b>Auto</b> (Light by day, Dark or Navy at night, following your computer). The theme colours the sheet too; with a PDF open, <b>Tint PDF pages</b> darkens or warms the pages to match.</li>
    </ul>
    <p class="g-tip">In the Notation and Both views, hover over a note to see its string and fret.</p>`],

  ['look', 'Colours, fonts, sizes and spacing', `
    <p>Open the <b>Settings</b> tab at the top of this window (or <b>View ▾ → Settings…</b>). Changes show on the sheet straight away and apply to every song.</p>
    <ul>
      <li><b>Theme and colours</b>: pick Light, Sepia, Dark or Navy, then change any colour: the sheet background, the notes (with the tab and jianpu numbers), the staff lines, the labels and bar notes, and for the app the window background, bars and panels, text, accent and play cursor. Each theme keeps its own colours; <b>use theme colour</b> puts one back. <b>Highlight opacity</b> sets how strong the highlight colours are (bars, PDF boxes, prints and the highlighter pen), also per theme; the preview shows the five colours on the sheet.</li>
      <li><b>Fonts</b>: pick a font for the labels and bar notes, the tab numbers, the jianpu numbers, the title and lyrics, and the app's buttons. Each list only shows fonts this computer has. <b>Music symbols</b> switches the notes and clefs between Petaluma (handwritten) and Bravura (printed); the page reloads for that.</li>
      <li><b>+ Add font file…</b> adds your own font (<code>.ttf</code> <code>.otf</code> <code>.ttc</code> <code>.woff</code> <code>.woff2</code>). It shows under its own name (from inside the font file) in “Your fonts” in every list, and is kept in this browser. Press × on it to remove it.</li>
      <li><b>Sizes</b>: the whole sheet (zoom), and separately the labels, bar notes, tab numbers, jianpu numbers and the app's buttons and menus (handy on a tablet).</li>
      <li><b>Spacing</b>: space between lines, space between notes, and bars per line (Auto fits the width).</li>
    </ul>
    <p class="g-tip"><b>Reset to defaults</b> puts everything back; fonts you added stay.</p>`],

  ['jianpu', 'Jianpu 简谱', `
    <ol>
      <li>Open <b>View ▾</b> and pick <b>Jianpu 简谱 (this song)</b>, or press <kbd>J</kbd>.</li>
      <li><b>Add</b> puts a numbered-notation line (with octave dots, underlines and dashes) under the staff. <b>Only</b> shows just the jianpu. <b>Off</b> hides it.</li>
    </ol>
    <p class="g-tip">In <b>Only</b>, the jianpu line carries everything: slurs right over the numbers, staccato and accents over them, bowing (拉 ⊓ / 推 V) and fermatas in a row above the line, and the finger labels on top. With <b>Add</b>, the staff shows the bowing and the jianpu line gets the slurs. Each song remembers its own choice; a labels file with <code>"jianpu": "only"</code> (or <code>"add"</code>) turns it on for that song.</p>
    <p class="g-tip"><b>View ▾ → Join empty bars</b> draws a run of bars where the part rests (a long intro or interlude) as one bar with a count. It is on for every song; turn it off there to see each bar. It only changes the drawing: playback is the same, and while editing every bar shows so you can click it.</p>`],

  ['finger', 'Fingering labels', `
    <ol>
      <li>Press <kbd>G</kbd> (or <b>Edit</b>, then the <b>Fingering</b> tab of the bar under the sheet) and click a note: a ring shows which one. The bar shows the buttons and keys for the part you're on.</li>
      <li>Type a finger. Each digit saves at once and jumps to the next note, so typing <kbd>1</kbd> <kbd>2</kbd> <kbd>4</kbd> <kbd>1</kbd> labels four notes. On drums, <kbd>R</kbd> and <kbd>L</kbd> work the same way.</li>
      <li><kbd>←</kbd> <kbd>→</kbd> move between notes. Made a mistake? <kbd>Backspace</kbd> goes back to the note before; type the right finger over it. <kbd>Del</kbd> clears a label.</li>
      <li>Press <kbd>+</kbd> right after a digit to also show the string and fret, e.g. “1 ‑A4”, or on piano and erhu the note name, e.g. “1 C5” (<kbd>+</kbd> again hides it).</li>
      <li>Other text (e.g. T for thumb): <b>Text…</b> or <kbd>Enter</kbd>.</li>
      <li><kbd>Tab</kbd> switches to the other tabs (to fix the note itself, or add a slur) without leaving the note. <b>Done</b>, <kbd>G</kbd> or <kbd>Esc</kbd> when you're finished.</li>
    </ol>
    <p class="g-tip">To fix one label when you're not editing, just click it: type the new finger and it saves. <kbd>Esc</kbd> keeps it as it was, <kbd>Del</kbd> removes it. While editing, clicking a label picks its note.</p>
    <p class="g-tip">While editing, <kbd>Ctrl+Z</kbd> / <kbd>Ctrl+Y</kbd> undo and redo every change, labels and notes alike. Otherwise they undo the last change to labels, bar notes, sections and highlights, until you open another song. (While drawing, they undo and redo drawings.)</p>
    <p class="g-tip">Piano: labels go under the staff the note is on (right hand under the top staff, left hand under the bottom one). On a chord, each digit moves up to the next note, low to high, so 1 3 5 labels a C‑E‑G chord; the labels stack with the top note's on top.</p>
    <p class="g-tip">When you finish a bar, other bars with exactly the same notes are offered: press <b>Copy labels</b> to label them too.</p>
    <p class="g-tip">Erhu (a part named erhu, or already labelled in Chinese): <kbd>1</kbd>–<kbd>4</kbd> type 一 二 三 四 and <kbd>0</kbd> the open string. <kbd>N</kbd> or <kbd>W</kbd> first puts 内 or 外 on the finger you type next (<kbd>N</kbd> <kbd>3</kbd> → 内三, drawn with a small 内 above the 三). <kbd>L</kbd> marks 拉 (down-bow ⊓) and <kbd>T</kbd> 推 (up-bow V) on the note, into the score; press it again to take it off. Labels on erhu, violin, voice and flute sit above the staff, over the bowing marks; Chinese labels use a brush font (KaiTi).</p>`],

  ['edit', 'Edit the score', `
    <ol>
      <li>Press <b>Edit</b> (top bar) or <kbd>E</kbd>, then click a note. A bar docked under the sheet shows what you can change, in four tabs: <b>Notes</b>, <b>Fingering</b>, <b>Marks</b> and <b>Bars &amp; key</b>. <kbd>Tab</kbd> / <kbd>Shift+Tab</kbd> switch tabs; the sheet stays where it is while you edit.</li>
      <li><b>Note</b>: pick the new note (jianpu digits when jianpu is on, else note names in the song's key). <b>·↑</b> <b>·↓</b> move it an octave, <b>♯</b> <b>♭</b> a semitone. <b>0</b> makes it a rest.</li>
      <li><b>String</b> (tab parts): every place on the neck the picked note can be played, as string and fret (E9, A4, D0 …). Click one to play the same note there; <kbd>Shift+↑</kbd> <kbd>Shift+↓</kbd> move it to the next higher or lower string.</li>
      <li><b>Length</b>: whole, half, quarter, eighth or sixteenth; <b>·</b> adds a dot. The bar stays full: a longer note takes its time from the notes after it (two eighths become one quarter in two clicks), a shorter one leaves a rest. <b>⌒</b> ties it to the note before (same pitch, held on); click it again to untie. Changing a tied note's pitch changes the held note too.</li>
      <li><b>+ Before</b> / <b>+ After</b> add a note next to it; <b>Delete</b> turns it into a rest so the bar keeps its length (on a rest, <b>Remove rest</b> takes it out). <b>+ Chord</b> adds a second note on the same beat (a third above; then pick its note). If a bar no longer adds up, the edit bar says so.</li>
      <li><b>Fingering</b>: see <i>Fingering labels</i>.</li>
      <li><b>Marks</b>: <b>pp</b>–<b>ff</b> set the dynamic from that note on (and change the playback volume); <b>cresc</b> / <b>dim</b> draw a hairpin; <b>⌒ Slur</b> slurs notes together; <b>拉 ⊓</b> / <b>推 V</b> bowing; <b>stacc.</b>, <b>&gt;</b> accent, <b>ten.</b>, <b>vib.</b>, <b>slide</b> (a shift into the next note), <b>ferm.</b> and <b>Words…</b> (text over the staff, like 回忆地). For a slur or hairpin over several notes, click the first one, then <kbd>Shift</kbd>+click the last. Pressing a mark that is on takes it off. Keys: <kbd>S</kbd> slur, <kbd>L</kbd> / <kbd>T</kbd> 拉 / 推, <kbd>A</kbd> accent, <kbd>.</kbd> staccato.</li>
      <li><b>Bars &amp; key</b>, from the bar of the picked note: <b>1 = ?</b> changes the key from there to the next key change (or the whole song). With <b>keep numbers</b> on, the jianpu stays the same and the notes move to the new key; off, the notes stay and the numbers change. <b>Time</b> sets the time signature from there on. <b>+ Bar before</b> / <b>+ Bar after</b> add an empty bar, <b>Delete bar</b> removes one (labels, bar notes, sections and the loop move along). <b>Start</b> / <b>End</b> mark a repeat (×2–×4), <b>1.</b> / <b>2.</b> the endings, and <b>Section…</b> names bars for practice (Shift+click a note in a later bar for several).</li>
      <li><b>▶ Bar</b> plays the whole bar once, so you can hear your changes in context.</li>
      <li>Keys: <kbd>1</kbd>–<kbd>7</kbd> and <kbd>0</kbd> (rest) change the note and go on to the next one, so typing <kbd>3</kbd> <kbd>5</kbd> <kbd>6</kbd> fixes three notes in a row; <kbd>←</kbd> <kbd>→</kbd> next note, <kbd>↑</kbd> <kbd>↓</kbd> octave, <kbd>Shift+↑</kbd> <kbd>Shift+↓</kbd> same note on the next string, <kbd>Del</kbd>. <kbd>Ctrl+Z</kbd> / <kbd>Ctrl+Y</kbd> undo and redo. <b>Done</b>, <kbd>E</kbd> or <kbd>Esc</kbd> when you're done.</li>
    </ol>
    <p class="g-tip">Changes are saved with the song and you hear each changed note. Fingering labels move along with their notes, and slurs stay. The file you opened is kept: <b>Go back to the original file</b> in the right panel undoes all changes.</p>`],

  ['draw', 'Draw on the sheet', `
    <ol>
      <li>Press <b>✎ Draw</b> (top bar) or <kbd>D</kbd>. The drawing tools appear on the left: <b>pen</b>, <b>highlighter</b>, <b>eraser</b>, and the colour button (colours and widths).</li>
      <li>Draw with a stylus or the mouse. The pen follows how hard you press. A finger scrolls the sheet, so your palm can rest on the screen; tap <b>✋</b> to draw with a finger instead.</li>
      <li>The eraser removes a whole drawing when you touch it. The pen's eraser end works too.</li>
      <li><b>Undo</b> / <b>Redo</b> (<kbd>Ctrl+Z</kbd> / <kbd>Ctrl+Y</kbd>), and the bin clears the drawings on this page (PDF) or part.</li>
      <li>Press <b>✓</b>, <kbd>D</kbd> or <kbd>Esc</kbd> when done.</li>
    </ol>
    <p class="g-tip">The tools slide away after a few seconds without drawing; tap the small tab at the left edge, start drawing, or move the mouse to the edge to bring them back. Drawings stay with their bar (or PDF page) when you zoom or the lines re-flow, are saved with the song, and can be hidden in <b>View ▾ → Drawings</b> or left out when printing.</p>
    <p class="g-tip"><b>⛶ Fullscreen</b> (top bar) shows just the sheet, with the same side bar for drawing, <b>①</b> fingering labels (tap a note, then type a finger), play / pause and leaving fullscreen (or <kbd>Esc</kbd>; while labelling, the first <kbd>Esc</kbd> stops the label).</p>`],

  ['rec', 'Play along with your recording', `
    <ol>
      <li>Open <b>Sound ▾</b> (bottom right), press <b>+ Add recording…</b> and pick an MP3, M4A or WAV of the song.</li>
      <li>The Sync window opens. It has three steps:
        <ol>
          <li><b>Where does the song start?</b> Skip it if the song starts right away. If the recording has an intro that isn't in the tab (a YouTube video often does), click where the song starts on the waveform and press <b>Song starts after here</b> (<kbd>I</kbd>): the intro turns grey. For an exact start, click bar 1 and press <b>Bar 1 starts here</b> (<kbd>B</kbd>).</li>
          <li><b>Auto-sync</b> (<kbd>A</kbd>): the app finds where the song starts, then follows it bar by bar on its beat, with the notes of the tab telling the beats apart, and puts a marker on every bar, also where the tempo changes. A backing track without the tab's part (no bass on a bass tab) is followed by its beat alone. If it picks the wrong one, choose <b>Follow: the notes</b> or <b>Follow: the beat</b> next to the button; the choice is kept with the recording. If the recording plays a repeat only once (covers often do), it notices; you can also set it under the button.
            <br>Already synced another recording of this song (the original, say, and now its backing track)? <b>Or copy the markers from</b> it: pick it and press <b>Copy</b>. Its bars are found in this one by their sound, however long either intro is; where this one plays a part differently (a longer break, a part added or left out) the bars after it are found again and the first is marked orange to check. It works when the two share something to go by: the same track, or the tab's notes in both.</li>
          <li><b>Check</b>: bars it isn't sure about are orange. <b>Check next</b> (<kbd>N</kbd>) plays from just before one; if it's right press <b>✓ It's right</b> (<kbd>Enter</kbd>), if not drag the marker to where the bar starts and press <b>Re-sync after bar …</b>, which finds the bars after it again, carrying on at the tempo of the bars before it (the next bar turns orange so you check it too). Nothing orange? <b>▶ Play from bar 1</b> and listen once. A click sounds on every marker while it plays.</li>
        </ol></li>
      <li><b>Undo</b> / <b>Redo</b> (<kbd>Ctrl+Z</kbd> / <kbd>Ctrl+Y</kbd>) take back any step. <b>Save &amp; use recording</b> when it sounds right.</li>
      <li>Switch between <b>Synth</b> and your recording in the <b>Sound ▾</b> menu. <b>Sync…</b> in the same menu reopens this window later. An orange dot on <b>Sound</b> means the recording that plays isn't synced yet.</li>
    </ol>
    <p class="g-tip">Slightly off while you practise? Press <kbd>,</kbd> to move the cursor 20 ms earlier or <kbd>.</kbd> for 20 ms later, from the bar playing now on. Or Shift+click a bar the moment it starts: it snaps to the beat you heard. It's saved at once.</p>
    <p class="g-tip">No notes to follow (drums only) or Auto-sync can't find it? Open <b>Tap it yourself</b>: press Play and tap <kbd>T</kbd> on the first beat of every bar.</p>
    <p class="g-tip">A song can have several recordings (the original, a backing track, a live version): add them with <b>+ Another recording…</b> and pick which one plays in the <b>Sound ▾</b> menu. Speed, Loop, Count-in and Metronome all work with the recording too.</p>`],

  ['pdf', 'PDF scores', `
    <ol>
      <li>Open or drop a <code>.pdf</code> (e.g. an erhu jianpu score). It's kept in the Library like a tab.</li>
      <li>Drag a box on the page to highlight it in a colour, pin a <b>Note</b> or name a <b>Section</b>. Click a highlight to recolour it, or press <kbd>Delete</kbd> to remove it.</li>
      <li><b>Sound ▾</b> → <b>+ Add recording…</b> adds an MP3; its waveform appears at the bottom. Click it to jump, drag on it to loop that part. Speed slows it without changing the pitch.</li>
      <li><b>Follow…</b> (in the <b>Sound ▾</b> menu) sets up follow-along: press Play and tap <kbd>T</kbd> as each line starts (<b>Line by line</b>) or as each page starts (<b>Page turns</b>). When the music goes back to an earlier line or page (a repeat or D.S.), click it on the page as it starts, then carry on with <kbd>T</kbd>. Once it's set up, the current line is highlighted, the page scrolls by itself, and clicking a line jumps there.</li>
      <li>No recording? <b>Metronome</b> in the <b>Sound ▾</b> menu practises with clicks only; the tempo button (e.g. ♩=72) sets the tempo and beats per bar, and the click sound and volumes. The recording's volume is in <b>Sound ▾</b>.</li>
    </ol>
    <p class="g-tip"><kbd>←</kbd> and <kbd>→</kbd> go back or forward 5 seconds. Click the title at the top to rename the score.</p>`],

  ['print', 'Print or save as PDF', `
    <ol>
      <li>Open <b>View ▾ → Print…</b>, or press <kbd>Ctrl+P</kbd>.</li>
      <li>Choose whether to include your fingering labels and bar notes, and the highlight colours and sections.</li>
      <li>For a PDF file, pick <b>Save as PDF</b> as the printer.</li>
    </ol>`],

  ['sounds', 'Better instrument sounds', `
    <ol>
      <li>Open <b>View ▾ → Load soundfont…</b></li>
      <li>Pick <code>sounds\\GeneralUser-GS.sf2</code> from the app's folder (or any other <code>.sf2</code> / <code>.sf3</code>).</li>
    </ol>
    <p class="g-tip">You only do this once per browser; it's remembered. <b>Use built-in</b> switches back. GeneralUser plays a little quieter, so turn the volume up a bit.</p>`],

  ['data', 'Your data and backups', `
    <ul>
      <li>Songs, notes and recordings are saved inside this browser, on this computer only. Chrome and Edge each keep their own.</li>
      <li>Clearing the browser's site data deletes them, so use <b>☰ Library → Export backup</b> now and then. Tick “Include recordings” to save those too.</li>
      <li><b>Import</b> puts a backup back, or moves your library to another computer or browser. If a song was changed more recently than its copy in the backup, your current copy is kept.</li>
      <li>The web link opens without internet after your first visit: the app saves itself in the browser. <b>View ▾ → Install as app…</b> (Chrome or Edge, on the link) gives it its own window and a Start menu / taskbar icon. The link and the installed app share one library; a copy opened from a folder on disk has its own (use Export backup and Import to move songs).</li>
    </ul>`],
];

/* Opens the ? window. shortcuts: the nodes for the Keyboard shortcuts tab. startTopic: a GUIDE id to scroll to. */
/* A topic list beside a scrolling page (the Guide, and Settings in settings.js): a topic jumps to its section,
   and scrolling marks the section in view. set([[id, title, section], ...]) fills it (again after a rebuild). */
function topicList(nav, body) {
  let secs = [];
  // a section's distance from the top of the page's content; layout offsets don't change while it scrolls
  const topOf = sec => sec.offsetTop - secs[0].offsetTop;
  const goTo = (id, smooth) => {
    const sec = secs.find(s => s.dataset.id === id); if (!sec) return;
    body.scrollTo({ top: topOf(sec), behavior: smooth ? 'smooth' : 'auto' });
    mark(id);
  };
  const mark = id => {
    for (const b of nav.children) b.classList.toggle('on', b.dataset.id === id);
    // keep the marked topic visible in the list (scrollIntoView here would stop the guide's smooth scroll)
    const b = nav.querySelector('.on'); if (!b) return;
    // (a column beside the guide; a row above it in a narrow window)
    const top = b.offsetTop - nav.firstChild.offsetTop, bottom = top + b.offsetHeight;
    if (top < nav.scrollTop) nav.scrollTop = top;
    else if (bottom > nav.scrollTop + nav.clientHeight) nav.scrollTop = bottom - nav.clientHeight;
    const left = b.offsetLeft - nav.firstChild.offsetLeft, right = left + b.offsetWidth;
    if (left < nav.scrollLeft) nav.scrollLeft = left;
    else if (right > nav.scrollLeft + nav.clientWidth) nav.scrollLeft = right - nav.clientWidth;
  };
  // mark the topic at the top of the page while scrolling (the last one once the page is at the bottom)
  const onScroll = () => {
    if (!secs.length) return;
    if (!body.clientHeight) { mark(secs[0].dataset.id); return; } // not on screen yet (a hidden tab)
    const atEnd = body.scrollTop + body.clientHeight >= body.scrollHeight - 4;
    let cur = secs[0];
    for (const s of secs) if (topOf(s) - 24 <= body.scrollTop) cur = s;
    mark(atEnd ? secs[secs.length - 1].dataset.id : cur.dataset.id);
  };
  body.addEventListener('scroll', onScroll, { passive: true });
  const set = list => {
    secs = list.map(([id, , sec]) => { sec.dataset.id = id; return sec; });
    nav.replaceChildren(...list.map(([id, title]) => h('button', { 'data-id': id, onclick: () => goTo(id, true) }, title)));
  };
  return { set, goTo, mark, onScroll };
}

function openHelp(shortcuts, startTopic = null, tab = null) {
  const body = h('div', { class: 'guide-body' });
  const nav = h('nav', { class: 'guide-nav' });
  const topics = topicList(nav, body);
  topics.set(GUIDE.map(([id, title, html], i) => {
    const sec = h('section', {}, h('h4', {}, `${i + 1} · ${title}`));
    sec.insertAdjacentHTML('beforeend', html);
    body.append(sec);
    return [id, title, sec];
  }));

  const panes = {
    guide: h('div', { class: 'help-pane guide' }, nav, body),
    keys: h('div', { class: 'help-pane keys-pane' }, shortcuts),
    settings: settingsPane(),
  };
  const tabs = h('div', { class: 'help-tabs', role: 'tablist' },
    h('button', { 'data-tab': 'guide', role: 'tab' }, 'Guide'),
    h('button', { 'data-tab': 'keys', role: 'tab' }, 'Keyboard shortcuts'),
    h('button', { 'data-tab': 'settings', role: 'tab' }, 'Settings'));
  const show = t => {
    for (const b of tabs.children) { const on = b.dataset.tab === t; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); }
    for (const [k, p] of Object.entries(panes)) p.hidden = k !== t;
    panes[t].refresh?.(); // a topic list set up while its tab was hidden marks the topic in view
    Prefs.set('helpTab', t);
  };
  tabs.onclick = e => { const t = e.target.closest('button')?.dataset.tab; if (t) show(t); };

  Modal.open([
    h('h3', {}, 'Help'), tabs, panes.guide, panes.keys, panes.settings,
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', onclick: () => Modal.close() }, 'Close')),
  ], 'help guide-modal');
  // the guide the first time; after that, whichever tab was used last
  const last = Prefs.get('helpTab', 'guide');
  show(tab || (panes[last] ? last : 'guide'));
  if (startTopic) requestAnimationFrame(() => topics.goTo(startTopic, false)); else topics.mark(GUIDE[0][0]);
}
