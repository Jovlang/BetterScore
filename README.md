# BetterScore

BetterScore is an Obsidian plugin for reading and annotating PDF sheet music. It is inspired by forScore, with an emphasis on portable, vault-native data.

The original PDF stays intact. BetterScore stores annotations, page bookmarks, and spread pairing in a versioned `.betterscore.json` sidecar beside the score, so you can sync or back up your work with the PDF.

![BetterScore showing thumbnail navigation, a two-page score spread, and highlighted passages](BetterScore.png)

BetterScore runs in Obsidian on desktop and mobile. It is in active beta development, and testing on physical iPads is ongoing.

## Install for development

1. Clone this repository to `<vault>/.obsidian/plugins/betterscore`. BetterScore requires Obsidian 1.8.7 or later.
2. Run `npm install`.
3. Run `npm run verify`.
4. Enable BetterScore under **Settings → Community plugins** in Obsidian.

## Find and open scores

- Right-click a vault PDF and choose **Open in BetterScore**, or open a PDF and run **BetterScore: Open active PDF in BetterScore** from the command palette.
- Use the music icon in the Obsidian ribbon or **BetterScore: Open score switcher** to search every PDF in the vault. The switcher shows recently opened PDFs first when the search box is empty.
- Browse the **BetterScore scores** tab in the left sidebar and filter by title or folder. Run **BetterScore: Show score library** to reopen the tab.

## Read and navigate

- Switch between **Continuous**, **Single page**, and **Two-page spread** from the toolbar or command palette. BetterScore keeps your place when changing layouts and restores the last page and view mode when you reopen a score.
- Turn pages with the toolbar arrows, Left/Right Arrow, Page Up/Page Down, or the **Previous page** and **Next page** commands. Home and End jump to the first and last pages. In single-page and spread views, swipe or tap a page edge to turn pages with **Draw with finger** off. Spreads advance two pages at a time. To adjust how pages pair, right-click **Two-page spread** or run **BetterScore: Toggle spread page pairing**.
- Open **Thumbnails** to jump to any page and see the current page highlighted. Use **Score bookmarks** to name the current page, jump to a saved page, or remove a bookmark. Bookmarks travel with the score’s annotation sidecar. The last page and view mode are stored in BetterScore’s plugin data.
- Zoom from 50% to 300% with the toolbar, Ctrl/⌘ + Plus or Minus, or Ctrl + mouse wheel. Use Ctrl/⌘ + 0 to reset to 100%. On iPad, turn off **Draw with finger** to pinch zoom in any layout. Above 100%, drag with one finger to pan and use the toolbar arrows to turn pages in single-page or spread view.
- Choose **Enter fullscreen** in the toolbar or run **BetterScore: Toggle fullscreen performance mode**. Apple Pencil annotation and practice audio playback continue to work, and BetterScore requests a screen wake lock where supported. Use **Exit fullscreen** or Escape to return to the regular view.

## Annotate and export

- Use the pressure-sensitive **Pen**, translucent **Marker**, or positioned multiline **Text** tool with a mouse, stylus, or Apple Pencil. To place text, select **Text** and click or tap where it belongs. Enable **Draw with finger** in the toolbar or command palette to annotate by touch. BetterScore remembers that setting.
- Choose independent color and width presets for **Pen** and **Marker** with the palette button. On desktop, you can also right-click either tool. BetterScore remembers the presets and applies changes to new strokes.
- Right-click **Eraser** to switch between **Stroke eraser**, which removes whole strokes, and **Precision eraser**, which removes parts of strokes. Either mode can remove a text annotation near its placement point. BetterScore remembers the selected mode.
- Use the toolbar or Ctrl/⌘ + Z to undo and Ctrl/⌘ + Shift + Z or Ctrl/⌘ + Y to redo. Annotations save automatically to the score’s sidecar, including when Obsidian goes into the background or the score closes.
- Use **Export flattened PDF** in the toolbar or **BetterScore: Export flattened annotated PDF** to share the score with its BetterScore annotations. The export creates `Score.annotated.pdf` beside the source PDF and uses the next available numbered name if needed. Large source PDFs require confirmation because export can use substantial memory.

## Practice audio (experimental)

Open **Practice audio** from the music note in the score toolbar. Choose **Add track** to link an existing vault audio file. Once tracks are linked, use the track title menu to switch tracks, add another track, rename a label, or unlink a track while keeping its audio file.

The player can play, pause, seek, and change speed from 50% to 150% using presets. Playback stops when you close the score or open a different score in the same tab. Open **Audio markers** to name the current playback position, jump to a marker on the selected track, or remove a marker through **Manage markers…**. Markers control audio position independently of score pages. Enable **Play when selecting a marker** to start playback from the selected time.

iPad audio playback and BetterSync transfers have been verified. With variable-bitrate (VBR) MP3s, jumping to an audio marker can land at a different time than the one saved. Format support and pitch preservation depend on the device’s media engine.

For `Requiem.pdf`, the optional `Requiem.pdf.betterscore-audio.json` sidecar stores track labels, relative file paths, time markers, and the PDF fingerprint. Sync or back up the sidecar with the PDF and audio files. If you move a score, move the audio sidecar with it. If a relative track path changes, add the track at its new location and unlink the old entry.

## Import a forScore archive (experimental, desktop)

Run **BetterScore: Import forScore archive (.4sb, experimental)**, select a `.4sb` archive, and choose **Import test copy**. BetterScore extracts score PDFs and preserves archive assets and metadata in a new folder under `BetterScore Imports`. Review `Import report.md` in that folder for imported, skipped, and unresolved items, then open the extracted PDFs in BetterScore.

The viewer can display matched PNG annotation overlays, supported text annotations, fine page rotation, and supported proportional portrait crops. Raster alignment is experimental. Setlists, audio links, `.4se` content, and other layout overrides are preserved as archive data where present. Flattened PDF export includes native BetterScore annotations and omits imported layers and page adjustments. If an import is interrupted, its folder keeps an `Incomplete import.md` marker for review.

## Development

```sh
npm install
npm run verify
```

`npm run verify` runs the TypeScript check, automated tests, and production build.

## Rendering architecture

`PageSurface` owns the PDF canvas, ink canvas, pointer listeners, render task, and bitmap cleanup for one mounted page. `PageSurfaceManager` builds continuous, single, and spread layouts from the same cached PDF geometry. Continuous cold-open reads only the active page geometry, creates cheap estimated placeholders for the full scroll range, and corrects each placeholder when its page approaches the viewport. Viewport observation, bounded rendering, and distant-canvas eviction keep the active window small. Paged modes mount only the one or two visible surfaces and fit them to both viewport width and height. Zoom resizes the mounted surfaces in place, keeping the previous PDF bitmap visible until a sharp replacement is ready. Canvas dimensions and render concurrency remain bounded. `ThumbnailStrip` has its own lazy, single-task low-resolution queue and releases PDF.js page resources after each render. `NavigationController` owns the shared viewer state and all page transitions, while the score view coordinates annotations, tools, and input adapters without constructing PDF canvases directly.

In paged modes, BetterScore prefetches nearby pages and can cache the entire document for small PDFs that fit its source and canvas memory budgets.

Flattened export rasterizes the transparent annotation layer at up to 2× resolution and places it over each original PDF page with `pdf-lib`. Because `pdf-lib` holds the source and complete output in memory, BetterScore requires confirmation when the source reaches 64 MiB on mobile or 192 MiB on desktop.

Run **BetterScore: Show render statistics** from the command palette while a score is active to inspect mounted surfaces, canvases, pixel area, render queues, cached geometries, estimated placeholders, cancellations, and the viewport-centered page.

On desktops with ample RAM, enable **Settings → BetterScore → High-memory desktop cache** (or use the command palette toggle). BetterScore then keeps recently rendered pages in each open score tab using an LRU cache. The configurable 256 MiB–2 GiB budget measures canvas backing stores per open tab. PDF.js resources and browser/GPU overhead are additional. Mobile always uses bounded viewport eviction.

## Annotation format

For a PDF named `Requiem.pdf`, BetterScore creates `Requiem.betterscore.json` when you save annotations, change spread pairing, or add a bookmark. Coordinates and widths are normalized to the PDF page so annotations remain aligned at different display sizes. BetterScore filters and simplifies incoming stroke samples, stores them as compact tuples, and queues saves in revision order.

BetterScore migrates older formats on load. Format v5 identifies the source PDF using its size and a fingerprint derived from its first and last 64 KiB to detect accidental replacement. Format v6 adds the spread-pairing offset. Format v7 adds named page bookmarks. Scores without bookmarks are still written as v6. Update BetterScore on all devices before editing scores with bookmarks.

BetterScore moves the annotation sidecar when you rename or move its PDF in Obsidian, provided the destination is free. If a PDF and its sidecar move together, a matching fingerprint lets BetterScore update the stored path when reopened. A fingerprint mismatch blocks annotation edits to protect the existing sidecar.

## Roadmap

- [x] Add viewport-based lazy rendering for large scores and mobile memory limits
- [x] Establish shared continuous/single/spread state and one navigation API
- [x] Add a view-mode switch between continuous vertical scrolling and page-by-page flipping
- [x] Add a dual-page spread for landscape screens with correct left/right page pairing
- [x] Preserve the current page in the shared state when switching viewing modes
- [x] Advance dual-page spreads by two pages while allowing single-page correction
- [x] Support toolbar, edge-tap, swipe, and keyboard page turns
- [x] Add zoom, thumbnails, and flattened PDF export
- [ ] Add pedal input

## License

BetterScore is free software licensed under the [GNU General Public License v3.0 only](LICENSE).
