<div align="center">

<img src=".github/assets/logo.svg" width="112" alt="Panel Reader logo">

# Panel Reader

**Read comics one panel at a time on your phone.**

Panels are found automatically, every page zooms from panel to panel, and your comics folder is read in place.<br>
Android app or web app. No account, no uploads, nothing leaves your phone.

[![Android build](https://img.shields.io/github/actions/workflow/status/KPourush/panel-reader/android.yml?label=android%20build&style=flat-square&logo=android&logoColor=white)](https://github.com/KPourush/panel-reader/actions/workflows/android.yml)
[![Web app](https://img.shields.io/github/actions/workflow/status/KPourush/panel-reader/pages.yml?label=web%20app&style=flat-square)](https://github.com/KPourush/panel-reader/actions/workflows/pages.yml)
[![Release](https://img.shields.io/github/v/release/KPourush/panel-reader?style=flat-square&color=ffb020)](https://github.com/KPourush/panel-reader/releases/latest)
![Android 8.0+](https://img.shields.io/badge/android-8.0%2B-3ddc84?style=flat-square)
![Formats](https://img.shields.io/badge/formats-CBZ%20%C2%B7%20CBR-ffb020?style=flat-square)
![Offline](https://img.shields.io/badge/no%20account-offline-5a0fc8?style=flat-square)

<a href="https://apps.obtainium.imranr.dev/redirect?r=obtainium://add/https://github.com/KPourush/panel-reader"><img src="https://raw.githubusercontent.com/ImranR98/Obtainium/main/assets/graphics/badge_obtainium.png" height="56" alt="Get it on Obtainium"></a>

**[Get the Android app](#android-app-recommended)** &nbsp;·&nbsp; **[Open the web app](https://kpourush.github.io/panel-reader/)**

[Install](#install) · [Highlights](#highlights) · [How panels are found](#how-panels-are-found) · [Known limits](#known-limits) · [Development](#development)

</div>

---

<p align="center">
<img src=".github/assets/android.png" width="100%" alt="Android app: library, series page, panel view and panel editor">
<br><sub>Android app. Screenshots use generated test pages.</sub>
</p>

## Why

On a phone, a full comic page is too small to read. Zooming and panning by hand on every page gets old fast. Panel Reader finds the panels on each page and shows them one at a time, in reading order, filling the screen.

A wide panel already fills the width of the page, so zooming to it barely helps. For those, the balloons and captions are shown again below the panel, enlarged until they are easy to read:

<p align="center">
<img src=".github/assets/textbox.png" width="270" alt="A wide panel with its three speech balloons enlarged below it">
</p>

## Highlights

<table>
<tr>
<td width="50%" valign="top">

### 🔍 Panel by panel
- Tap right for the next panel, left for the previous one
- Smooth zoom; keep the rest of the page visible, dim it, or black it out (Android)
- **Small lettering is enlarged** below or beside the panel, in reading order
- Last panel → first panel of the next page
- Double-tap for the full page
- Western or manga order, per comic

</td>
<td width="50%" valign="top">

### 📁 Your folder, in place
- Link your comics folder once; nothing is copied or uploaded
- Mihon local-source layout: one folder per series with `cover.jpg` and `details.json`
- Multi-GB CBZ volumes open instantly (pages are read one at a time)
- **Rescan** picks up new volumes

</td>
</tr>
<tr>
<td valign="top">

### ✏️ Fix any page
- Long-press a page to see its panels
- Drag edges or corners: they snap to the drawn borders (Android)
- Tap **+** to accept a suggested panel, or drag to draw one (Android)
- Delete, merge, reorder, undo
- Fixes are saved per page; **Reset page** undoes them

</td>
<td valign="top">

### 📚 Library
- Series shelf with covers and progress
- Resumes at the exact page and panel
- At the end of a volume, tap again for the next one
- Sort by recent or title; works offline

</td>
</tr>
</table>

## Install

### Android app (recommended)

1. Install it one of two ways:
   - **With updates:** in [Obtainium](https://github.com/ImranR98/Obtainium), use the badge above, or tap **Add app** and paste `https://github.com/KPourush/panel-reader`.
   - **By hand:** download the APK from the [latest release](https://github.com/KPourush/panel-reader/releases/latest) and open it.
2. Tap **Link comics folder** and pick your comics folder.

The app keeps access to that folder for good: no reconnecting, and new volumes show up whenever you open the library. Nothing is copied; the only thing it stores is a small cover thumbnail per volume.

Updates install over the old version and keep your progress and panel fixes. Only the early debug builds (`panel-reader-debug-apk`) have to be uninstalled first, which clears their progress.

**Controls:** tap right / left (or swipe) for the next / previous panel, pinch to zoom, double-tap for the full page, long-press to fix panels, tap the middle for the page slider and settings (including **Rest of page**: dark, visible or dimmed, and **Enlarge text**: normal, large or off). The volume keys also turn panels.

### Web app

<details>
<summary><b>Use it in the browser instead</b></summary>

<p align="center">
<img src=".github/assets/series.png" width="200" alt="Web app: series">&nbsp;
<img src=".github/assets/reader.png" width="200" alt="Web app: reading one panel">&nbsp;
<img src=".github/assets/editor.png" width="200" alt="Web app: fixing panels">
</p>

1. Open **[kpourush.github.io/panel-reader](https://kpourush.github.io/panel-reader/)** in Chrome on Android.
2. ⋮ menu → **Install app** (or **Add to Home screen**).
3. Tap **Link folder** and pick your comics folder.

Android Chrome forgets folder access when the tab is closed. If you see **Reconnect folder**, tap it once to keep reading. Your progress and panel fixes are kept either way.

</details>

<details>
<summary><b>Other ways to add comics</b></summary>

- **+ Files** adds single CBZ/CBR files. They are copied into the app's storage.
- Browsers without folder linking (Firefox, older Chrome) show **+ Folder**, which copies the folder into the app's storage instead.
- In the web app, CBR files can't be read in place; they are extracted into the app's storage, and CBRs over about 1 GB are refused, because the browser's RAR reader has to load the whole file into memory. The Android app reads CBR (RAR4 and RAR5) in place.

</details>

## How panels are found

```mermaid
flowchart LR
    A[Page image] --> B[Shrink to 1000 px<br>greyscale]
    B --> C[Gutter colour<br>from the page border]
    C --> D[Close small gaps<br>in panel borders]
    D --> E[Flood-fill the gutter<br>from the edges]
    E --> F[What's left = panels<br>cut bubbles that bridge gutters<br>drop small blobs]
    F --> L[Split touching or overlapping<br>panels along border lines,<br>straight or tilted]
    L --> G[Box, or 4-corner outline<br>if slanted, per panel]
    G --> H[Reading order<br>rows, then columns]
```

Splash pages count as one panel. Pages where some panels bleed off the edge use the white or black paper on the rest of the border as the gutter. Empty paper around a panel is trimmed off, so the art reaches the edges of the screen. Stops that would show nothing new are cleared up: empty ends cut off a panel, blank paper, doubles, and insets without a border or lettering. Detection runs in the background and is cached per page.

Lettering is found by shape, not read: small, level, evenly spaced pieces of strong contrast on an even ground. If its capitals would be under about 10 dp high on your screen (13 with **large**), the reader picks the layout that makes them readable with the fewest extra taps: enlarged below the panel, beside it, or the panel itself in zoomed steps.

## Known limits

<details>
<summary><b>When detection gets it wrong</b></summary>

| Page | What you get |
|---|---|
| Panels that touch or overlap | Split where a straight border line is visible; merged where figures or balloons cover most of it |
| Tilted panels with no gutter | Split where a white or black border line runs across; panels stacked like loose photos often stay merged |
| Long straight lines in the art (doors, windows, horizons, beams) | Sometimes one panel too many |
| Insets without lettering or a clear border | Shown as part of the panel around them, without a stop of their own |
| Borderless art, or art crossing a gutter | Merged into one panel |
| A speech bubble bridging a *slanted* gutter, or one wider than ~40% of the panel | Merged into one panel |
| Hand-drawn sound effects, very large or strongly slanted lettering | Not enlarged; still visible in the panel |
| Lettering in other scripts (such as Japanese) | Mostly not found, so not enlarged; tuned on English comics |
| Teeth, windows and similar rows of shapes | Now and then enlarged as if they were text |
| Pages of solid text (credits, scripts) | Cut into many pieces; double-tap for the full page and pinch |
| Art that bleeds off every edge, with no border lines inside | Whole page as one panel |

Long-press the page to fix it. The fix is saved for that page. On Android, when an update detects the same panels as your fix, it switches to the detected edges; if your panels differ, yours stay.

</details>

## Development

<details>
<summary><b>Commands and layout</b></summary>

```
cd web
npm ci
npm run dev        # local dev server
npm test           # detector and zip unit tests (Vitest)
npm run test:e2e   # Playwright on a Pixel 7 viewport
npm run fixtures   # regenerate fixtures/ (synthetic pages + expected output)
node scripts/inspect-cbz.ts <file.cbz> <outdir>   # contact sheets of detected panels, for tuning
```

- `web/src/detect/` is the detector: pure functions (pixels in, ordered quads and lettering out). `text.ts` finds the lettering, `tidy.ts` clears up repeated and empty stops, `layout.ts` decides how a panel is shown. Thresholds live in `DEFAULT_PARAMS` (`types.ts`); bump `DETECTOR_VERSION` when results change so cached pages are re-detected.
- `android/` is the Kotlin + Compose app. `android/app/src/main/java/.../detect/` is a line-for-line port of the detector; keep the two in step.
- `fixtures/` holds generated test pages (no copyrighted art) with their expected panels. Both detectors must match the same expected output.

```
cd android
./gradlew testDebugUnitTest   # detector port vs fixtures/, ZIP reader
./gradlew assembleDebug       # app/build/outputs/apk/debug/app-debug.apk
```

Needs JDK 17 and the Android SDK (`local.properties` → `sdk.dir`).
- Every push to `main` runs all tests and deploys `web/dist` to GitHub Pages ([`pages.yml`](.github/workflows/pages.yml)); Android changes run the Kotlin tests and build the signed APK ([`android.yml`](.github/workflows/android.yml)).
- To release a new Android version, raise `versionCode` and `versionName` in `android/app/build.gradle.kts` and push. The workflow publishes the GitHub Release. The signing key is kept outside the repo and in the repository secrets.

</details>

---

<sub>Panel Reader is a personal project. It has no accounts, analytics or network calls; your comics, progress and panel fixes stay on your phone. Not affiliated with any comic publisher or with Mihon.</sub>
