NOTES-TAB
=========
Double-click "notes-tab.html" (opens in Chrome or Edge). No internet needed.
Keep the whole folder together: the page needs the "app" and "lib" folders next to it.
Or use the link https://oreow1.github.io/notes-tab/ : after the first visit it opens without
internet too, and View -> "Install as app..." gives it its own window and a Start menu icon.
("sounds" is optional: it only holds the better soundfont, see below.)

OPEN A SONG
  Drag a Guitar Pro file (.gp .gp5 .gpx ...) or MusicXML onto the window, or press "Open file" (in the Library, on the start screen, or Ctrl+O).
  Every song you open is kept in the Library (top left) with its notes, sections,
  highlights, loop, mixer, speed and recording sync. Try samples\Test Groove (sample).gp first.

PRACTICE
  Press ? in the player for a step-by-step guide and all shortcuts. The main ones:
  Space ........ play / pause          Home ..... back to start
  [  ] ......... speed -5% / +5%       L ........ loop (selected bars, or whole song)
                 (Speed and Metronome show the tempo you hear, e.g. ♩=53; type a tempo in the
                  Speed popup's BPM box to practise at exactly that tempo)
  C ............ count-in on/off       M ........ metronome on/off
                 (count-in is one bar of clicks before playing and before every loop repeat;
                  both also work with your recording, at the recording's own tempo)
                 The Metronome button opens its menu: click sound (Beep, Woodblock, Click, Cowbell,
                  Hi-hat), a louder first beat, clicks between beats (8ths or triplets), and the
                  metronome and count-in volumes. The same for every song.
                 Sound -> "Metronome": only the clicks sound while the cursor moves through the tab, at
                  the tab's tempo (Speed, Loop and Count-in still work).
                 Metronome menu -> "On its own": a plain metronome with its own tempo and beats per bar,
                  with or without a song open. "Float" puts it in a small window with beat lights that
                  stays over the sheet. Space stops it; so does playing the song.
  N ............ note on selected bar  Esc ...... clear selection
  G ............ fingering labels (see below)
  E ............ edit notes in the score (see FIX NOTES IN THE SCORE)
  T ............ staff: tab / both / notation (kept per song)   F ........ follow cursor on/off
  B ............ play cursor: note / whole bar / off (kept per song)
  J ............ jianpu 简谱: off / added line / jianpu only (kept per song)
  Click a bar to select it; drag across bars to select several. A toolbar appears just above:
    Note, Section (named; click its label later to loop it), Loop, or a highlight colour.
  While Loop is on, dragging across bars loops those bars instead. The loop is saved with the song.
  Rename the highlight colours in the right panel (e.g. "Hard", "Got it").
  Part button (top bar, e.g. "Bass · 4-string ▾"): pick which part to show, and mute / solo / volume per
    instrument, the master volume (or the recording's volume), or "Only this track".
  Fingering, Edit and Draw sit together in the top bar: only one is on at a time.
  View (top bar): staff for this song (tab, both or notation only), the default staff for new songs,
    labels & bar notes on/off, follow cursor, zoom, space between lines (− / +), light/dark, print,
    instrument sounds. Each song remembers its own staff; songs you haven't set use the default.
  A part with no tab (e.g. an erhu or violin MusicXML score) always shows as notation.
  Jianpu 简谱 (View, or J): Add puts a numbered-notation line (with octave dots, underlines and dashes)
    under the staff; Only shows just the jianpu (bow marks and slurs are drawn on the staff, so they
    don't show then). Kept per song. A labels file with "jianpu": "add" switches it on for that song.
  Play cursor (View, or B): Note shows a moving line on the note being played (with a faint tint on
    its bar), Bar shows only the tint on the bar being played, Off shows nothing. Kept per song.
  Bar notes show under their bar in handwriting; click one to edit it. Drag one anywhere and it stays
    there with its bar (also when lines re-flow); double-click puts it back under the bar.
  THEMES (View -> Theme): Light, Sepia, Dark or Navy, for the app and the sheet, or Auto (Light by day,
    Dark or Navy at night, following the computer's light / dark setting; pick which in Settings). With a PDF open, "Tint PDF
    pages" darkens or warms the pages to match. Prints are black on white unless you tick "Use the theme's
    colours" in the Print window.
  SETTINGS (? -> Settings, or View -> Settings...): your own colours for each theme (sheet background, notes,
    staff lines, labels, window, bars and panels, text, accent, play cursor) and how strong highlights are (Highlight
    opacity: bars, PDF boxes, prints and the highlighter pen); fonts for the labels and bar notes, tab numbers, jianpu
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

FIX NOTES IN THE SCORE
  Press E (or "Edit" in the top bar) and click a note: a palette opens right above it.
  Note: pick the new note (jianpu digits 1-7 with jianpu on, else note names in the song's key);
    ·↑ ·↓ octave up / down, ♯ ♭ a semitone; 0 makes it a rest.
    String (tab parts): the same note on another string, e.g. E9, A4 or D0; click one.
  Length: whole, half, quarter, eighth, sixteenth; · adds a dot. The bar stays full: a longer note takes
    its time from the notes after it, a shorter one leaves a rest. ⌒ ties it to the note before (held on);
    click again to untie. Changing a tied note's pitch changes the held note too.
  + Before / + After add a note next to it; + Chord adds a second note on the same beat. Delete turns a note into a rest (the bar keeps its length);
    on a rest, "Remove rest" takes it out. If a bar no longer adds up, the palette says so.
  Marks: pp-ff set the dynamic from that note on (also the playback volume); cresc / dim hairpins; ⌒ Slur;
    拉 ⊓ / 推 V bowing; stacc., > accent, ten., vib., slide (a shift into the next note), ferm., and
    Words... (text over the staff, like 回忆地). For a slur or hairpin over several notes, click the first
    one, then Shift+click the last. Pressing a mark that is on takes it off.
  ▶ Bar plays the whole bar once to hear your changes.
  Keys: 1-7, 0 (rest) change the note and go on to the next one (type 3 5 6 to fix three notes);
    Left / Right next note, Up / Down octave, Shift+Up / Down same note on the next string, Del. Ctrl+Z / Ctrl+Y undo / redo. E to finish.
  Changes are saved with the song (as a Guitar Pro file); you hear each changed note, and fingering labels
  move with their notes; slurs stay. The file you opened is kept: "Go back to the original file" (right panel)
  undoes all changes.

FINGERING LABELS
  Press G (or "Fingering" in the top bar) and click a note. A strip at the top of the sheet shows the keys
  for the part you're on, and a ring shows the note being labelled.
  Type a finger: each digit saves at once and jumps to the next note, so 1 2 4 1 labels four notes.
  On drums, R and L work the same way. Left / Right arrows move between notes; Backspace in an empty
  box goes back to the note before (type over it to fix it); Del clears a label. Done or Esc to finish.
  Press + right after a digit to also show the string and fret from the tab: "1 -A4" (+ again hides it).
  On piano, erhu and other parts without strings, + shows the note name instead: "1 C5".
  Other text (e.g. T for thumb): type it, then Enter (Shift+Enter: previous note).
  Leave it empty to remove a label. Click any label to change it, also outside fingering mode.
  Ctrl+Z / Ctrl+Y undo and redo changes to labels, bar notes, sections and highlights (until you open
  another song; while drawing they undo drawings).
  When you finish a bar, bars with exactly the same notes are offered: "Same notes in bars 40, 63"
  -> Copy labels (or ignore it). Labels are kept per song and track.
  ERHU (a part named erhu, or already labelled in Chinese): 1-4 type 一 二 三 四, 0 the open string.
  N or W first puts 内 or 外 on the next finger (N 3 -> 内三, a small 内 above the 三). L marks 拉 (down-bow), T 推 (up-bow), into
  the score (again: off). On erhu, violin, voice and flute the labels sit above the staff, over the bowing
  marks; Chinese labels use a brush font (KaiTi).
  PIANO: labels go under the staff the note is on (right hand under the top staff, left hand under the
  bottom one). On a chord each digit moves up to the next note, low to high: 1 3 5 labels C-E-G.
  A chord's labels stack, with the top note's label on top.

YOUR OWN RECORDING
  Sound (bottom right, "Sound: Synth ▾") -> "+ Add recording..." -> pick an MP3 / M4A / WAV of the song.
  The Sync window has three steps:
  1 Where does the song start? Skip it if the song starts right away. If the recording has an intro
    that isn't in the tab (YouTube videos often do), click where the song starts and press
    "Song starts after here" (I): the intro turns grey. For an exact start, click bar 1 and press
    "Bar 1 starts here" (B).
  2 Auto-sync (A): the app follows the tab's notes through the recording and puts a marker on every
    bar, also where the tempo changes. If the recording plays a repeat only once (covers often do),
    it notices; you can also set it under the button ("twice, as written" / "only once").
  3 Check: bars it isn't sure about are orange. "Check next" (N) plays from just before one; if it's
    right press "It's right" (Enter), if not drag the marker to where the bar starts and press
    "Re-sync after bar ...", which finds the bars after it again (the next bar turns orange to check).
    Nothing orange? "Play from bar 1" and listen once. A click sounds on every marker.
  Undo / Redo (Ctrl+Z / Ctrl+Y) take back any step. "Save & use recording" when it sounds right.
  A click beside the window or Esc doesn't throw away unsaved markers: use Cancel for that.
  "Tap it yourself" (for drums only, or if Auto-sync can't find it): press Play and tap T on the first
  beat of every bar (rewind and tap again to redo from there). "Snap taps to the beat" moves each tap
  onto the nearest note attack (within 80 ms). With "keep its tempo to the end" ticked, the tab carries
  on at the last tempo after the last marker.
  WHILE YOU PRACTISE: slightly off? , moves the cursor 20 ms earlier and . 20 ms later, from the bar
  playing now on. Or Shift+click a bar the moment it starts: it snaps to the beat you heard. Both are
  saved at once.
  The Sound menu (bottom right) switches between Synth and your recording, and its button shows what plays.
  "Sync ..." in the same menu reopens the Sync window. An orange dot on Sound: the recording isn't synced yet.
  SEVERAL RECORDINGS: a song can have more than one (e.g. the original, a backing track without bass,
  a live version). Add them with "+ Another recording..." in the Sync window, or drop several MP3s at once.
  Pick which one plays in the Sound menu, or "+ Add recording..." for another.
  Each recording keeps its own bar sync. Sync... always works on the one picked.
  With the recording: Metronome clicks on the synced beats, and Count-in gives one bar of clicks
  at the recording's tempo before it starts (and before every loop repeat).

PDF SCORES (e.g. erhu jianpu)
  Open or drop a .pdf. It is kept in the Library like a tab, with its own notes and recording.
  Drag a box on the page: highlight it in a colour, pin a Note, or name a Section.
  Click a highlight to recolour or remove it (Delete).
  Sound (bottom right) -> "+ Add recording..." adds an MP3; the waveform appears at the bottom:
    click it to jump, drag on it to loop that part. Speed slows the recording without changing pitch.
  "Follow..." (in the Sound menu) sets up follow-along: press Play and tap T as each line starts (Line by line),
    or only when each page starts (Page turns). When the music goes back to an earlier line or page
    (a repeat or D.S.), click it on the page as it starts, then carry on with T. While paused, click a
    dashed line box to skip it, drag across a missed line to add it. Once it's set up, the current line
    is highlighted, the page scrolls by itself, and clicking a line jumps there. Select lines and
    press Loop to loop just those.
  Sound -> "Metronome" (instead of Recording) practises with metronome clicks only. The tempo button (e.g. ♩=72)
    sets tempo, beats per bar and tap tempo, and the click sound and volumes; Count-in gives one bar of
    clicks first. The recording's volume is at the bottom of the Sound menu.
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
  The link, the installed app and a copy opened from the folder each keep their own library
  (the link and the installed app share one); Export backup / Import moves songs between them.

CREDITS
  Notation and playback: alphaTab (MPL-2.0). Music font: Petaluma by Steinberg (SIL OFL),
  with Bravura (SIL OFL) kept as a fallback.
  Instrument sounds: Sonivox soundfont (Apache 2.0). Licences are in lib\licenses.
  Optional sounds: GeneralUser GS by S. Christian Collins, schristiancollins.com
  (free to use; licence in sounds\GeneralUser-GS LICENSE.txt).
  PDF display: pdf.js by Mozilla (Apache 2.0), licences in lib\licenses.
  Handwriting for labels, bar notes and bar numbers: Petaluma Script by Steinberg (SIL OFL), lib\licenses.
