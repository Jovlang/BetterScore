# BetterScore

BetterScore is an Obsidian plugin for reading and annotating PDF sheet music. It is inspired by forScore, with an emphasis on portable, vault-native data.

The original PDF is never modified. BetterScore stores normalized annotation strokes in a versioned `.betterscore.json` sidecar beside the score, making annotations straightforward to sync, back up, and inspect independently of the plugin.

![BetterScore showing thumbnail navigation, a two-page score spread, and highlighted passages](BetterScore.png)

## Current features

- Continuous, single-page, and two-page spread PDF reading
- Viewport-based lazy page rendering with bounded canvas memory
- Incremental continuous startup that loads only the active page geometry before first render
- Mouse, stylus, and Apple Pencil annotation input
- Pressure-sensitive pen
- Semi-transparent marker; independent, persistent color and width presets for pen and marker
- Positioned multiline text annotations
- Stroke eraser
- Persistent stroke and precision eraser modes from the Eraser button's right-click menu
- Undo and redo, including keyboard shortcuts
- Automatic sidecar saving
- Serialized, revision-aware saves that flush on background and close
- Compact tuple-based sidecars with live sample filtering and stroke simplification
- PDF fingerprints and automatic sidecar moves when source PDFs are renamed
- A fuzzy BetterScore quick switcher containing every PDF in the vault
- A native left sidebar tab for browsing and filtering vault PDFs by title or folder. Reopen it with **BetterScore: Show score library**.
- Shared continuous/single/spread viewer state and a mode-aware navigation controller
- Pure, DOM-independent spread pairing and transition functions
- Central Pencil, finger, and mouse input routing policy
- Named page bookmarks per score: add the current page, jump to saved pages, and remove bookmarks from **Score bookmarks** in the toolbar
- Automatically restores the last page and view mode (stored in plugin data, not the annotation sidecar)
- Persistent finger-drawing toggle for touch annotation on iPad
- Page navigation from arrow keys, Page Up/Down, Home/End, and command-palette actions
- Finger swipe and edge-tap page turns in single and spread modes
- Persistent per-score spread pairing correction from the Spread button's right-click menu or command palette
- Bounded neighbor prefetch so paged modes reuse rendered surfaces instead of rerendering every turn
- Adaptive full-document paged caching for small PDFs within explicit source and canvas-memory budgets
- Optional high-memory desktop cache that retains recently rendered pages across background tabs
- Sharp, centered 50–300% zoom with keyboard shortcuts, Ctrl+wheel, and bounded canvas dimensions
- Two-finger pinch zoom on iPad in continuous, single-page, and spread modes. Turn off **Draw with finger** to use it. At magnifications above 100%, drag with one finger to pan; use the toolbar arrows to turn pages in single-page or spread mode.
- Fullscreen performance mode from the toolbar or command palette: keeps Pencil annotation available, leaves audio playback alone, and requests screen wake lock where supported.
- A lazy, low-resolution thumbnail strip with current-page tracking
- Non-destructive flattened PDF export to a new sibling file
- Explicit memory warning before large flattened exports
- Desktop and mobile support

BetterScore is in active beta development. Its core reader, annotation, navigation, persistence, and export workflows are implemented; physical iPad hardening remains ongoing.

## Install for development

1. Clone this repository to `<vault>/.obsidian/plugins/betterscore`.
2. Run `npm install`.
3. Run `npm run verify`.
4. Enable BetterScore under **Settings → Community plugins** in Obsidian.

Right-click a PDF and choose **Open in BetterScore**, or open a PDF and run **BetterScore: Open active PDF in BetterScore** from the command palette.

Select **Pen** or **Marker**, then click or tap the **palette** button to choose its color and width. On desktop, you can also right-click either tool directly. Changes apply to new strokes only.

## Development

```sh
npm install
npm run verify
```

`npm run verify` runs the TypeScript check, model tests, and production build.

## Rendering architecture

`PageSurface` owns the PDF canvas, ink canvas, pointer listeners, render task, and bitmap cleanup for one mounted page. `PageSurfaceManager` builds continuous, single, and spread layouts from the same cached PDF geometry. Continuous cold-open reads only the active page geometry, creates cheap estimated placeholders for the full scroll range, and corrects each placeholder when its page approaches the viewport. Viewport observation, bounded rendering, and distant-canvas eviction keep the active window small. Paged modes mount only the one or two visible surfaces and fit them to both viewport width and height. Zoom resizes the mounted surfaces in place, keeping the previous PDF bitmap visible until a sharp replacement is ready. Canvas dimensions and render concurrency remain bounded. `ThumbnailStrip` has its own lazy, single-task low-resolution queue and releases PDF.js page resources after each render. `NavigationController` owns the shared viewer state and all page transitions, while the score view coordinates annotations, tools, and input adapters without constructing PDF canvases directly.

Flattened export preserves the original PDF and writes `Score.annotated.pdf` (or the next available numbered name). It rasterizes only the transparent annotation layer, at up to 2× resolution, and places that layer over each original PDF page with `pdf-lib`. Because `pdf-lib` holds the source and complete output in memory, BetterScore requires explicit confirmation for large exports (64 MiB on mobile, 192 MiB on desktop).

Run **BetterScore: Show render statistics** from the command palette while a score is active to inspect mounted surfaces, canvases, pixel area, render queues, cached geometries, estimated placeholders, cancellations, and the viewport-centered page.

On desktops with ample RAM, enable **Settings → BetterScore → High-memory desktop cache** (or use the command palette toggle). BetterScore then keeps recently rendered pages in each open score tab using an LRU cache. The configurable 256 MiB–2 GiB budget applies to each open tab and measures canvas backing stores; PDF.js resources and browser/GPU overhead are additional. Mobile always uses bounded viewport eviction.

## Annotation format

For a PDF named `Requiem.pdf`, BetterScore creates `Requiem.betterscore.json`. Coordinates and widths are normalized to the PDF page so annotations remain aligned at different display sizes.

The format is versioned and migrations are handled when sidecars are loaded. Format v5 identifies the source PDF using its size and a replacement fingerprint derived from its first and last 64 KiB. This is an efficient accidental-replacement check, not a full-file content hash. Format v6 stores the score's spread-pairing offset while keeping the current page out of the portable document. Format v7 stores named page bookmarks in the same sidecar. Scores without bookmarks are still written as v6; update BetterScore on all devices before editing scores with bookmarks. A matching fingerprint allows moved files to self-heal their stored path; mismatched content is never allowed to overwrite an existing sidecar silently.

## Roadmap

- [x] Add viewport-based lazy rendering for large scores and mobile memory limits
- [x] Establish shared continuous/single/spread state and one navigation API
- [x] Add a view-mode switch between continuous vertical scrolling and page-by-page flipping
- [x] Add a dual-page spread for landscape screens with correct left/right page pairing
- [x] Preserve the current page in the shared state when switching viewing modes
- [x] Advance dual-page spreads by two pages while allowing single-page correction
- [x] Support toolbar, edge-tap, swipe, and keyboard page turns; pedal input remains later
- [x] Add zoom, thumbnails, and flattened PDF export

## License

BetterScore is free software licensed under the [GNU General Public License v3.0 only](LICENSE).


## Practice audio (experimental)

Click the **Practice audio** note icon in the toolbar and choose **Add track** from the track title menu to link an existing
vault file. Start with MP3, name each track as needed, and use the player to
seek or change speed. Unlinking does not delete audio. Playback stops when
the score is closed or switched. Use the bookmark icon to name the current
playback position or jump to a saved marker. Markers are stored per track in
the audio sidecar and do not trigger automatic page turns. Enable **Play when
selecting a marker** in the bookmark menu to start playback from a selected marker.

The optional `<score>.pdf.betterscore-audio.json` sidecar stores relative
paths, track labels, and a PDF fingerprint. Back up or sync it with the PDF and
audio files. Automatic relinking on moves is not yet supported: keep the
sidecar next to its PDF and add an audio file's new location if its path changed.
Playable formats and pitch-preserving speed depend on the device's media
engine; iPad playback and BetterSync transfer have not been verified.