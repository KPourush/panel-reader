<div align="center">

<img src=".github/assets/logo.svg" width="112" alt="Panel Reader logo">

# Panel Reader

**Read comics one panel at a time on your phone.**

Panels are found automatically, every page zooms from panel to panel, and your comics folder is read in place.<br>
Android app or web app. No account, no uploads, nothing leaves your phone.

[![Open the app](https://img.shields.io/badge/open-the%20app-ffb020?style=flat-square)](https://kpourush.github.io/panel-reader/)
[![Tests and deploy](https://img.shields.io/github/actions/workflow/status/KPourush/panel-reader/pages.yml?label=tests%20%2B%20deploy&style=flat-square)](https://github.com/KPourush/panel-reader/actions/workflows/pages.yml)
![PWA](https://img.shields.io/badge/PWA-works%20offline-5a0fc8?style=flat-square)
![Android](https://img.shields.io/badge/Android-8.0%2B-3ddc84?style=flat-square)
![Formats](https://img.shields.io/badge/formats-CBZ%20%C2%B7%20CBR-3ddc84?style=flat-square)

**[kpourush.github.io/panel-reader](https://kpourush.github.io/panel-reader/)**

[Install](#install) · [Highlights](#highlights) · [How panels are found](#how-panels-are-found) · [Known limits](#known-limits) · [Development](#development)

</div>

---

<div align="center">
<img src=".github/assets/series.png" width="250" alt="A series with its volumes">&nbsp;&nbsp;
<img src=".github/assets/reader.png" width="250" alt="Reading one panel">&nbsp;&nbsp;
<img src=".github/assets/editor.png" width="250" alt="Fixing panels by hand">
<br><sub>Screenshots use generated test pages.</sub>
</div>

## Why

On a phone, a full comic page is too small to read. Zooming and panning by hand on every page gets old fast. Panel Reader finds the panels on each page and shows them one at a time, in reading order, filling the screen.

## Highlights

<table>
<tr>
<td width="50%" valign="top">

### 🔍 Panel by panel
- Tap right for the next panel, left for the previous one
- Smooth zoom; the rest of the page is dimmed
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
- Drag corners, add, delete, merge, reorder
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

1. Download the APK from the latest [Android build](https://github.com/KPourush/panel-reader/actions/workflows/android.yml) (**Artifacts** → `panel-reader-debug-apk`) and install it.
2. Tap **Link comics folder** and pick your comics folder.

The app keeps access to that folder for good: no reconnecting, and new volumes show up whenever you open the library. Nothing is copied; the only thing it stores is a small cover thumbnail per volume.

**Controls:** tap right / left for the next / previous panel, double-tap for the full page, long-press to fix panels, tap the middle for the page slider and settings. The volume keys also turn panels.

### Web app

1. Open **[kpourush.github.io/panel-reader](https://kpourush.github.io/panel-reader/)** in Chrome on Android.
2. ⋮ menu → **Install app** (or **Add to Home screen**).
3. Tap **Link folder** and pick your comics folder.

Android Chrome forgets folder access when the tab is closed. If you see **Reconnect folder**, tap it once to keep reading. Your progress and panel fixes are kept either way.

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
    F --> G[4-corner outline<br>per panel]
    G --> H[Reading order<br>rows, then columns]
```

Splash pages count as one panel. Pages where some panels bleed off the edge use the white or black paper on the rest of the border as the gutter. Detection runs in the background and is cached per page.

## Known limits

<details>
<summary><b>When detection gets it wrong</b></summary>

| Page | What you get |
|---|---|
| Panels touching each other with no gutter | Merged into one panel |
| Borderless art, or art crossing a gutter | Merged into one panel |
| Gradient or textured gutters | Whole page as one panel |
| A speech bubble bridging a *slanted* gutter, or one wider than ~40% of the panel | Merged into one panel |
| Art that bleeds off every edge | Whole page as one panel |

Long-press the page to fix it. The fix is saved for that page.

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

- `web/src/detect/` is the detector: a pure function (pixels in, ordered quads out). Thresholds live in `DEFAULT_PARAMS` (`types.ts`); bump `DETECTOR_VERSION` when results change so cached pages are re-detected.
- `android/` is the Kotlin + Compose app. `android/app/src/main/java/.../detect/` is a line-for-line port of the detector; keep the two in step.
- `fixtures/` holds generated test pages (no copyrighted art) with their expected panels. Both detectors must match the same expected output.

```
cd android
./gradlew testDebugUnitTest   # detector port vs fixtures/, ZIP reader
./gradlew assembleDebug       # app/build/outputs/apk/debug/app-debug.apk
```

Needs JDK 17 and the Android SDK (`local.properties` → `sdk.dir`).
- Every push to `main` runs all tests and deploys `web/dist` to GitHub Pages ([`pages.yml`](.github/workflows/pages.yml)); Android changes run the Kotlin tests and build the APK ([`android.yml`](.github/workflows/android.yml)).

</details>

---

<sub>Panel Reader is a personal project. It has no accounts, analytics or network calls; your comics, progress and panel fixes stay on your phone. Not affiliated with any comic publisher or with Mihon.</sub>
