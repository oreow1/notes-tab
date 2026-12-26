# notes-tab

A practice player for tabs and scores that runs in your browser. No install, no account, works offline.

- **Guitar Pro and MusicXML**: tab and/or notation, plus a jianpu (简谱) line for numbered notation.
- **PDF scores** (e.g. erhu jianpu): highlight, add notes, and follow along with a recording.
- **Practice tools**: loops, speed control, count-in, a metronome with five sounds and eighth or triplet clicks (over the music, clicks only, or on its own in a floating window), volume sliders, sections, highlights, bar notes and fingering labels.
- **Your own recordings**: sync an MP3 to the tab and play along.
- **Draw and customise**: annotate with a stylus; light, sepia, dark and navy themes for the whole sheet; your own colours, fonts (or upload one), sizes and spacing.

## Use it

**Online:** <https://oreow1.github.io/notes-tab/>. After the first visit the link also opens without internet (the app saves itself in the browser), and **View → Install as app…** (Chrome or Edge) gives it its own window and a Start menu / taskbar icon.

**Offline:** download the ZIP (green **Code** button → **Download ZIP**, or from **Releases**), unzip it, and double-click `notes-tab.html` (Chrome or Edge). Keep the whole folder together.

Then drag a Guitar Pro file (`.gp`, `.gp5`, `.gpx` …), a MusicXML file or a PDF onto the window. Try `samples/Test Groove (sample).gp` first.

A step-by-step guide and all the keyboard shortcuts are in the app (press `?`), and also in [README.txt](README.txt).

## Your data

Songs, notes, labels and recordings are saved **in your own browser** (IndexedDB). Nothing is uploaded anywhere. Clearing the browser's site data deletes them, so use **Library → Export backup** now and then. The online version and a downloaded copy keep separate libraries.

## Licence

Copyright (C) 2026 oreow1

notes-tab's own code (`notes-tab.html`, `index.html`, `app/`, the READMEs) is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License, version 3 or (at your option) any later version. It is distributed WITHOUT ANY WARRANTY. See [LICENSE](LICENSE).

The bundled third-party parts keep their own licences (texts in `lib/licenses` and `sounds/`):

| Part | Licence |
|---|---|
| [alphaTab](https://www.alphatab.net/) (notation and playback), `lib/alphatab-src.js` | MPL-2.0 |
| [pdf.js](https://mozilla.github.io/pdf.js/) by Mozilla, `lib/pdf*.js` | Apache-2.0 (and the font/wasm licences listed there) |
| Petaluma, Petaluma Script and Bravura fonts by Steinberg | SIL Open Font License 1.1 |
| Sonivox soundfont (built-in sounds), `lib/soundfont.js` | Apache-2.0 |
| [GeneralUser GS](https://schristiancollins.com) by S. Christian Collins, `sounds/GeneralUser-GS.sf2` | its own licence: free to use and redistribute, see `sounds/GeneralUser-GS LICENSE.txt` |
