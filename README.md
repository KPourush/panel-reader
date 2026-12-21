# Panel Reader

Panel-by-panel comic reader for CBZ/CBR. Phase 1 is a PWA (`web/`), Phase 2 a native Android port (`android/`).
Both use the same panel detector and are tested against the same synthetic fixtures (`fixtures/`).

## Web (`web/`)

```
npm ci
npm run dev        # local dev server
npm test           # detector unit tests (Vitest)
npm run test:e2e   # Playwright on a Pixel 7 viewport
npm run fixtures   # regenerate fixtures/ (pages + expected JSON)
```

Pushing to `main` runs the tests and deploys `web/dist` to GitHub Pages.

## Library layout

"+ Folder" imports a Mihon local-source folder: one sub-folder per series with `cover.jpg`,
`details.json` (title, author, artist, description, genre, status) and the CBZ/CBR volumes.
CBZs are copied whole into browser storage (OPFS) and read page by page, so multi-GB volumes work.
CBRs are extracted with libarchive (WASM), which loads the whole file into memory: over ~1 GB is refused.

## Detector

`web/src/detect/` is a pure function (RGBA pixels in, ordered quads out). Tunable thresholds are in
`DEFAULT_PARAMS` in `types.ts`; bump `DETECTOR_VERSION` when output changes so cached results are recomputed.

Known weak spots: borderless art, panels that bleed off the page with no gutter, gradient or textured
gutters, art crossing gutters, and speech bubbles bridging slanted gutters. Use edit mode (long press) to fix a page.
