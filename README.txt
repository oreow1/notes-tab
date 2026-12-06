NOTES-TAB
=========
Double-click "notes-tab.html" (opens in Chrome or Edge). No internet needed.
Keep the whole folder together: the page needs the "app" and "lib" folders next to it.
("sounds" is optional: it only holds the better soundfont, see below.)

OPEN A SONG
  Drag a Guitar Pro file (.gp .gp5 .gpx ...) or MusicXML onto the window, or press "Open file".
  Every song you open is kept in the Library (top left) with its notes, sections,
  highlights, loop, mixer, speed and recording sync. Try samples\Test Groove (sample).gp first.

PRACTICE
  Press ? in the player for a step-by-step guide and all shortcuts. The main ones:
  Space ........ play / pause          Home ..... back to start
  [  ] ......... speed -5% / +5%       L ........ loop (selected bars, or whole song)
  C ............ count-in on/off       M ........ metronome on/off
                 (count-in is one bar of clicks before playing and before every loop repeat;
                  both also work with your recording, at the recording's own tempo)
  N ............ note on selected bar  Esc ...... clear selection
  G ............ fingering labels (see below)
  T ............ staff: tab / both / notation (kept per song)   F ........ follow cursor on/off
  B ............ play cursor: note / whole bar / off (kept per song)
  J ............ jianpu 简谱: off / added line / jianpu only (kept per song)
  Click a bar to select it; drag across bars to select several. A toolbar appears just above:
    Note, Section (named; click its label later to loop it), Loop, or a highlight colour.
  While Loop is on, dragging across bars loops those bars instead. The loop is saved with the song.
  Rename the highlight colours in the right panel (e.g. "Hard", "Got it").
  Mixer (top bar): mute / solo / volume per instrument, or "Only this track".
  View (top bar): staff for this song (tab, both or notation only), the default staff for new songs,
    labels & bar notes on/off, follow cursor, zoom, space between lines (− / +), light/dark, print,
    instrument sounds. Each song remembers its own staff; songs you haven't set use the default.
  A part with no tab (e.g. an erhu or violin MusicXML score) always shows as notation.
  Jianpu 简谱 (View, or J): Add puts a numbered-notation line (with octave dots, underlines and dashes)
    under the staff; Only shows just the jianpu (bow marks and slurs are drawn on the staff, so they
    don't show then). Kept per song. A labels file with "jianpu": "add" switches it on for that song.
  Play cursor (View, or B): Note shows a moving line on the note being played (with a faint tint on
    its bar), Bar shows only the tint on the bar being played, Off shows nothing. Kept per song.
  Bar notes show under their bar in handwriting; click one to edit it.
  THEMES (View -> Theme): Light, Sepia, Dark or Navy, for the app and the sheet, or Auto (Light by day,
    Dark or Navy at night, following the computer's light / dark setting; pick which in Settings). With a PDF open, "Tint PDF
    pages" darkens or warms the pages to match. Prints are black on white unless you tick "Use the theme's
    colours" in the Print window.
  SETTINGS (? -> Settings, or View -> Settings...): your own colours for each theme (sheet background, notes,
    staff lines, labels, window, bars and panels, text, accent, play cursor); fonts for the labels and bar notes, tab numbers, jianpu
    numbers, title and lyrics, and the app's buttons; music symbols in Petaluma (handwritten) or Bravura
    (printed). "+ Add font file..." adds your own .ttf / .otf / .ttc / .woff / .woff2 (kept in this browser).
    Sizes for the labels, bar notes, tab and jianpu numbers and the app itself; space between lines and notes,
    bars per line. For every song; "Reset to defaults" puts it all back (the theme stays).
  DRAWING (D, or "✎ Draw" in the top bar): draw on the sheet with a stylus or the mouse. Tools on the left:
    pen (follows pen pressure), highlighter, eraser (touch a drawing to remove it; the pen's eraser end works
    too), colour and width, undo / redo (Ctrl+Z / Ctrl+Y), clear. A finger scrolls, so a resting palm leaves
    no marks; tap the hand button to draw with a finger. The tools slide away after a few seconds without
    drawing: tap the small tab at the left edge to bring them back. Drawings stay with their bar (or PDF
    page) when you zoom, are saved with the song, and can be hidden (View -> Drawings) or left out of a print.
  FULLSCREEN (⛶ in the top bar): just the sheet, with the side bar for drawing, fingering labels (the ① button,
    or G), play / pause and leaving fullscreen (or Esc; while labelling, Esc first stops the label, and in
    Chrome / Edge you hold Esc to leave fullscreen).
  In the Notation and Both views, hover over a note to see its string and fret.
  Print or save as PDF: View -> Print... (or Ctrl+P). Choose whether to include the fingering labels
    and bar notes, and the highlight colours and sections. For a PDF, pick "Save as PDF" as the printer.

FINGERING LABELS
  Press G (or "Fingering" in the top bar) and click a note.
  Type a finger: each digit saves at once and jumps to the next note, so 1 2 4 1 labels four notes.
  Press + right after a digit to also show the string and fret from the tab: "1 -A4" (+ again hides it).
  On piano, erhu and other parts without strings, + shows the note name instead: "1 C5".
  Other text (e.g. T for thumb): type it, then Enter (Shift+Enter: previous note).
  Leave it empty to remove a label. Click an existing label to change it. Esc when done.
  When you finish a bar, bars with exactly the same notes are offered: "Same notes in bars 40, 63"
  -> Copy labels (or ignore it). Labels are kept per song and track.
  PIANO: labels go under the staff the note is on (right hand under the top staff, left hand under the
  bottom one). On a chord each digit moves up to the next note, low to high: 1 3 5 labels C-E-G.
  A chord's labels stack, with the top note's label on top.

YOUR OWN RECORDING
  "+ Recording" (bottom right) -> pick an MP3 / M4A / WAV of the song.
  Quickest: click where bar 1 starts on the waveform, press "Bar 1 starts here" (B), then "Auto-sync":
  the app finds every bar in the recording by itself (best on recordings with a steady beat).
  Or: press Play and tap T on the first beat of every bar (rewind and tap again to redo from there).
  "Snap taps to the beat" moves each tap onto the nearest note attack (within 80 ms).
  "Click on bar markers" plays a short click on every marker while the recording plays, so you can
  hear whether they line up. Drag the blue markers on the waveform to fine-tune. With "keep the tempo I tapped" ticked,
  the tab carries on at your tapped tempo after the last tap.
  Switch Synth / Recording at the bottom. The Recording half shows the recording's name.
  SEVERAL RECORDINGS: a song can have more than one (e.g. the original, a backing track without bass,
  a live version). Add them with "+ Another recording..." in the Sync window, or drop several MP3s at once.
  Click the recording's name at the bottom to pick which one plays, or "+ Add recording..." for another.
  Each recording keeps its own bar sync. Sync... always works on the one picked.
  With the recording: Metronome clicks on the synced beats, and Count-in gives one bar of clicks
  at the recording's tempo before it starts (and before every loop repeat).

PDF SCORES (e.g. erhu jianpu)
  Open or drop a .pdf. It is kept in the Library like a tab, with its own notes and recording.
  Drag a box on the page: highlight it in a colour, pin a Note, or name a Section.
  Click a highlight to recolour or remove it (Delete).
  "+ Recording" (bottom right) adds an MP3; the waveform appears at the bottom:
    click it to jump, drag on it to loop that part. Speed slows the recording without changing pitch.
  "Follow..." sets up follow-along: press Play and tap T as each line starts (Line by line),
    or only when each page starts (Page turns). Click a dashed line box to skip it, drag across
    a missed line to add it. Then the current line is highlighted and the page scrolls by itself,
    and clicking a line jumps there. Select lines and press Loop to loop just those.
  "Click" (instead of Recording) practises with metronome clicks only. The tempo button (e.g. ♩=72)
    sets tempo, beats per bar and tap tempo; Count-in gives one bar of clicks first.
  Arrow keys go back/forward 5 seconds. Click the title at the top to rename the score.

BETTER INSTRUMENT SOUNDS (optional)
  The built-in sounds are small and basic. A better set is included: sounds\GeneralUser-GS.sf2
  (GeneralUser GS 2.0.3 by S. Christian Collins, 32 MB). To use it: View -> Load soundfont...
  -> pick that file. You only do this once per browser: it is remembered next time.
  "Use built-in" switches back. Any other .sf2 / .sf3 soundfont works the same way.
  GeneralUser plays a little quieter than the built-in sounds; turn the volume up a bit.

WHERE YOUR DATA LIVES
  Songs and notes are saved inside the browser (per browser: Chrome and Edge each have their own).
  Clearing the browser's site data deletes them, so use Library -> Export backup now and then.
  Import puts a backup back (or moves your library to another PC/browser). If a song is already in
  the library and was changed more recently than the backup copy, the library copy is kept.

CREDITS
  Notation and playback: alphaTab (MPL-2.0). Music font: Petaluma by Steinberg (SIL OFL),
  with Bravura (SIL OFL) kept as a fallback.
  Instrument sounds: Sonivox soundfont (Apache 2.0). Licences are in lib\licenses.
  Optional sounds: GeneralUser GS by S. Christian Collins, schristiancollins.com
  (free to use; licence in sounds\GeneralUser-GS LICENSE.txt).
  PDF display: pdf.js by Mozilla (Apache 2.0), licences in lib\licenses.
  Handwriting for labels, bar notes and bar numbers: Petaluma Script by Steinberg (SIL OFL), lib\licenses.
