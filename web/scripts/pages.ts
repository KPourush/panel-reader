/**
 * Synthetic comic pages with known panel layouts. Everything is drawn from
 * code (shapes and noise), so no copyrighted art is involved.
 */
import { Canvas, clipHalf, inset, mulberry32, type P, type RGB } from './raster.ts';

export interface PageSpec {
  name: string;
  rtl: boolean;
  canvas: Canvas;
  /** Expected panels in reading order: normalised [x0, y0, x1, y1]. */
  truth: [number, number, number, number][];
  /** Expected page kind (panels / splash / no-gutter). */
  kind: string;
  /** Expected lettering: one box per balloon or caption, where the page has real letters. */
  text?: [number, number, number, number][];
}

type Style = 'ink' | 'color';
const WHITE: RGB = [250, 250, 248];
const BLACK: RGB = [12, 12, 14];

function rectPoly(x0: number, y0: number, x1: number, y1: number): P[] {
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
}

function bounds(poly: P[], w: number, h: number): [number, number, number, number] {
  const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
  return [Math.min(...xs) / w, Math.min(...ys) / h, Math.max(...xs) / w, Math.max(...ys) / h];
}

function drawPanel(cv: Canvas, poly: P[], style: Style, rnd: () => number, palette: 'dark' | 'light' = 'dark') {
  const inner = inset(poly, 4);
  if (style === 'ink') {
    cv.fillPoly(poly, BLACK);
    cv.fillPoly(inner, WHITE);
  } else {
    const base = palette === 'dark'
      ? ([60 + rnd() * 80, 70 + rnd() * 80, 90 + rnd() * 90] as RGB)
      : ([190 + rnd() * 50, 185 + rnd() * 50, 170 + rnd() * 60] as RGB);
    cv.fillPoly(poly, base.map(Math.round) as RGB);
  }
  // some "art": ellipses and triangles clipped to the panel interior
  const xs = inner.map((p) => p[0]), ys = inner.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const n = 4 + Math.floor(rnd() * 5);
  for (let k = 0; k < n; k++) {
    const cx = x0 + rnd() * (x1 - x0), cy = y0 + rnd() * (y1 - y0);
    const r = 15 + rnd() * Math.min(x1 - x0, y1 - y0) * 0.25;
    const col: RGB = style === 'ink'
      ? (k % 2 ? BLACK : [110, 110, 115])
      : palette === 'dark'
        ? [Math.round(rnd() * 255), Math.round(rnd() * 200), Math.round(rnd() * 255)]
        : [Math.round(20 + rnd() * 120), Math.round(20 + rnd() * 120), Math.round(20 + rnd() * 120)];
    if (k % 3 === 2) {
      cv.fillPoly([[cx, cy - r], [cx + r, cy + r * 0.8], [cx - r, cy + r * 0.6]], col, inset(poly, 6));
    } else {
      cv.fillEllipse(cx, cy, r, r * (0.5 + rnd()), col, inset(poly, 6));
    }
  }
}

function bubble(cv: Canvas, cx: number, cy: number, rx: number, ry: number) {
  cv.fillEllipse(cx, cy, rx, ry, BLACK);
  cv.fillEllipse(cx, cy, rx - 3, ry - 3, WHITE);
  for (let k = -1; k <= 1; k++) cv.rect(cx - rx * 0.55, cy + k * ry * 0.35 - 3, cx + rx * 0.55, cy + k * ry * 0.35 + 3, BLACK);
}

/** Rows of equal height, each row split into `cols[i]` equal panels. Returns polygons in LTR reading order. */
function gridPolys(w: number, h: number, m: number, g: number, cols: number[]): P[][] {
  const out: P[][] = [];
  const rh = (h - 2 * m - g * (cols.length - 1)) / cols.length;
  cols.forEach((c, r) => {
    const cw = (w - 2 * m - g * (c - 1)) / c;
    for (let k = 0; k < c; k++) {
      const x0 = m + k * (cw + g), y0 = m + r * (rh + g);
      out.push(rectPoly(x0, y0, x0 + cw, y0 + rh));
    }
  });
  return out;
}

function simple(name: string, w: number, h: number, cols: number[], style: Style, seed: number, opts: { rtl?: boolean; bg?: RGB; palette?: 'dark' | 'light' } = {}): PageSpec {
  const rnd = mulberry32(seed);
  const cv = new Canvas(w, h, opts.bg ?? WHITE);
  const m = Math.round(w * 0.05), g = Math.round(w * 0.024);
  const polys = gridPolys(w, h, m, g, cols);
  for (const p of polys) drawPanel(cv, p, style, rnd, opts.palette);
  cv.noise(6, rnd);
  let truth = polys.map((p) => bounds(p, w, h));
  if (opts.rtl) {
    // reverse within each row
    const rows: typeof truth[] = [];
    let i = 0;
    for (const c of cols) { rows.push(truth.slice(i, i + c).reverse()); i += c; }
    truth = rows.flat();
  }
  return { name, rtl: !!opts.rtl, canvas: cv, truth, kind: 'panels' };
}

function slanted(): PageSpec {
  const w = 1000, h = 1500, m = 50, g = 12; // g = half gutter
  const rnd = mulberry32(3);
  const cv = new Canvas(w, h, WHITE);
  const page = rectPoly(m, m, w - m, h - m);
  // a*x + b*y + c >= 0 half-planes
  const aboveL1 = (p: P[]) => clipHalf(p, 0.06, -1, 520 - 30 - g);        // y <= 520 + 0.06(x-500) - g
  const belowL1 = (p: P[]) => clipHalf(p, -0.06, 1, -(520 - 30) - g);      // y >= ... + g
  const aboveL2 = (p: P[]) => clipHalf(p, -0.05, -1, 980 + 25 - g);        // y <= 980 - 0.05(x-500) - g
  const belowL2 = (p: P[]) => clipHalf(p, 0.05, 1, -(980 + 25) - g);
  const leftV1 = (p: P[]) => clipHalf(p, -1, 0.12, 480 - 90 - g);          // x <= 480 + 0.12(y-750) - g
  const rightV1 = (p: P[]) => clipHalf(p, 1, -0.12, -(480 - 90) - g);
  const leftV2 = (p: P[]) => clipHalf(p, -1, -0.1, 600 + 120 - g);         // x <= 600 - 0.1(y-1200) - g
  const rightV2 = (p: P[]) => clipHalf(p, 1, 0.1, -(600 + 120) - g);
  const polys = [
    aboveL1(page),
    leftV1(aboveL2(belowL1(page))),
    rightV1(aboveL2(belowL1(page))),
    leftV2(belowL2(page)),
    rightV2(belowL2(page)),
  ];
  for (const p of polys) drawPanel(cv, p, 'ink', rnd);
  cv.noise(6, rnd);
  return { name: 'slanted', rtl: false, canvas: cv, truth: polys.map((p) => bounds(p, w, h)), kind: 'panels' };
}

function splash(): PageSpec {
  const w = 1000, h = 1500, m = 30;
  const rnd = mulberry32(4);
  const cv = new Canvas(w, h, WHITE);
  const p = rectPoly(m, m, w - m, h - m);
  drawPanel(cv, p, 'color', rnd);
  bubble(cv, 300, 200, 120, 60);
  cv.noise(6, rnd);
  return { name: 'splash', rtl: false, canvas: cv, truth: [bounds(p, w, h)], kind: 'splash' };
}

function fullBleed(): PageSpec {
  const w = 1000, h = 1500;
  const rnd = mulberry32(5);
  const cv = new Canvas(w, h, WHITE);
  for (let y = 0; y < h; y += 40) {
    const v = Math.round(30 + (200 * y) / h);
    cv.rect(0, y, w, y + 40, [v, Math.round(v * 0.9), Math.min(255, v + 25)]);
  }
  for (let k = 0; k < 25; k++) {
    cv.fillEllipse(rnd() * w, rnd() * h, 40 + rnd() * 160, 40 + rnd() * 160,
      [Math.round(rnd() * 255), Math.round(rnd() * 255), Math.round(rnd() * 255)]);
  }
  cv.noise(6, rnd);
  return { name: 'full-bleed', rtl: false, canvas: cv, truth: [[0, 0, 1, 1]], kind: 'no-gutter' };
}

function bubbles(): PageSpec {
  const w = 1000, h = 1500;
  const rnd = mulberry32(7);
  const cv = new Canvas(w, h, WHITE);
  const polys = gridPolys(w, h, 50, 24, [2, 2]);
  for (const p of polys) drawPanel(cv, p, 'ink', rnd);
  bubble(cv, 250, 750, 60, 45);   // across the horizontal gutter (TL-BL)
  bubble(cv, 500, 300, 70, 40);   // across the vertical gutter (TL-TR)
  cv.fillEllipse(500, 1478, 30, 12, BLACK); // SFX alone in the bottom margin: dropped
  cv.fillEllipse(972, 400, 14, 30, BLACK);  // SFX 8 px from TR: merged into TR
  cv.noise(6, rnd);
  const truth = polys.map((p) => bounds(p, w, h));
  truth[1] = [truth[1][0], truth[1][1], 986 / w, truth[1][3]];
  return { name: 'bubbles', rtl: false, canvas: cv, truth, kind: 'panels' };
}

function broken(): PageSpec {
  const w = 1000, h = 1500;
  const rnd = mulberry32(8);
  const cv = new Canvas(w, h, WHITE);
  const polys = gridPolys(w, h, 50, 24, [1, 2]);
  for (const p of polys) {
    drawPanel(cv, p, 'ink', rnd);
    const [a, b] = p[0];
    const [c, d] = p[2];
    // 3 px gaps through the border on every side
    cv.rect((a + c) / 2, b - 1, (a + c) / 2 + 3, b + 6, WHITE);
    cv.rect((a + c) / 2 + 90, d - 6, (a + c) / 2 + 93, d + 1, WHITE);
    cv.rect(a - 1, (b + d) / 2, a + 6, (b + d) / 2 + 3, WHITE);
    cv.rect(c - 6, (b + d) / 2 - 70, c + 1, (b + d) / 2 - 67, WHITE);
  }
  cv.noise(6, rnd);
  return { name: 'broken-borders', rtl: false, canvas: cv, truth: polys.map((p) => bounds(p, w, h)), kind: 'panels' };
}

function mangaStack(): PageSpec {
  const w = 1000, h = 1500;
  const rnd = mulberry32(9);
  const cv = new Canvas(w, h, WHITE);
  const tl = rectPoly(50, 50, 488, 500), tr = rectPoly(512, 50, 950, 500);
  const tall = rectPoly(50, 524, 488, 1450);
  const rt = rectPoly(512, 524, 950, 975), rb = rectPoly(512, 999, 950, 1450);
  for (const p of [tl, tr, tall, rt, rb]) drawPanel(cv, p, 'ink', rnd);
  cv.noise(6, rnd);
  const truth = [tr, tl, rt, rb, tall].map((p) => bounds(p, w, h));
  return { name: 'manga-stack', rtl: true, canvas: cv, truth, kind: 'panels' };
}

/** Two panels on white paper at the top, a big panel bleeding off the left, right and bottom edges. */
function mixedBleed(): PageSpec {
  const w = 1000, h = 1500;
  const rnd = mulberry32(13);
  const cv = new Canvas(w, h, WHITE);
  const a = rectPoly(50, 50, 488, 560), b = rectPoly(512, 50, 950, 560);
  const bleed = rectPoly(0, 590, w, h);
  drawPanel(cv, a, 'ink', rnd);
  drawPanel(cv, b, 'ink', rnd);
  drawPanel(cv, bleed, 'color', rnd);
  cv.noise(6, rnd);
  return { name: 'mixed-bleed', rtl: false, canvas: cv, truth: [a, b, bleed].map((p) => bounds(p, w, h)), kind: 'panels' };
}

/** A panel with a black (or white) frame line, as in most modern comics. */
function framed(cv: Canvas, box: [number, number, number, number], rnd: () => number, line: RGB = BLACK) {
  const [x0, y0, x1, y1] = box;
  cv.rect(x0, y0, x1, y1, line);
  drawPanel(cv, rectPoly(x0 + 5, y0 + 5, x1 - 5, y1 - 5), 'color', rnd, line === BLACK ? 'light' : 'dark');
}

/** Panels that overlap each other: no gutter between them, only border lines. */
function staggered(): PageSpec {
  const w = 1000, h = 1500;
  const rnd = mulberry32(21);
  const cv = new Canvas(w, h, WHITE);
  const boxes: [number, number, number, number][] = [[30, 30, 430, 540], [400, 60, 970, 545], [60, 535, 530, 1000], [510, 540, 960, 985], [30, 980, 970, 1470]];
  for (const b of boxes) framed(cv, b, rnd);
  cv.noise(6, rnd);
  return { name: 'staggered', rtl: false, canvas: cv, truth: boxes.map(([a, b, c, d]) => [a / w, b / h, c / w, d / h]), kind: 'panels' };
}

/** Full-bleed art with two framed insets on top. */
function insets(): PageSpec {
  const w = 1000, h = 1500;
  const rnd = mulberry32(22);
  const cv = new Canvas(w, h, WHITE);
  // Diagonal bands of colour: art up to the page edge, no single gutter colour, no straight border lines.
  for (let k = 0; k < 16; k++) {
    const y = -500 + k * 130;
    cv.fillPoly([[0, y], [w, y + 420], [w, y + 550], [0, y + 130]], [Math.round(30 + rnd() * 190), Math.round(30 + rnd() * 190), Math.round(30 + rnd() * 190)]);
  }
  for (let k = 0; k < 14; k++) cv.fillEllipse(rnd() * w, rnd() * h, 40 + rnd() * 120, 40 + rnd() * 120, [Math.round(rnd() * 200), Math.round(rnd() * 200), Math.round(rnd() * 200)]);
  const boxes: [number, number, number, number][] = [[560, 90, 930, 520], [70, 960, 500, 1400]];
  for (const b of boxes) framed(cv, b, rnd, WHITE);
  cv.noise(6, rnd);
  return { name: 'insets', rtl: false, canvas: cv, truth: [[0, 0, 1, 1], ...boxes.map(([a, b, c, d]) => [a / w, b / h, c / w, d / h] as [number, number, number, number])], kind: 'panels' };
}

/** Full-bleed page cut by slanted white lines: no gutter, no straight borders. */
function tilted(): PageSpec {
  const w = 1000, h = 1500;
  const rnd = mulberry32(23);
  const cv = new Canvas(w, h, [70, 80, 90]);
  const polys: P[][] = [
    [[0, 0], [w, 0], [w, 420], [0, 560]],
    [[0, 560], [560, 482], [470, 1100], [0, 1040]],
    [[560, 482], [w, 420], [w, 1168], [470, 1100]],
    [[0, 1040], [w, 1168], [w, h], [0, h]],
  ];
  for (const p of polys) drawPanel(cv, p, 'color', rnd, 'dark');
  const line = (x0: number, y0: number, x1: number, y1: number, steep: boolean) =>
    cv.fillPoly(steep ? [[x0 - 5, y0], [x0 + 5, y0], [x1 + 5, y1], [x1 - 5, y1]] : [[x0, y0 - 5], [x1, y1 - 5], [x1, y1 + 5], [x0, y0 + 5]], WHITE);
  line(0, 560, w, 420, false);
  line(0, 1040, w, 1168, false);
  line(560, 482, 470, 1100, true);
  cv.noise(6, rnd);
  return { name: 'tilted', rtl: false, canvas: cv, truth: polys.map((p) => bounds(p, w, h)), kind: 'panels' };
}

/** Balloons and captions with real letters, at the size printed comics have (0.9% of the page height). */
function lettering(): PageSpec {
  const w = 1040, h = 1600;
  const rnd = mulberry32(31);
  const cv = new Canvas(w, h, WHITE);
  const polys = [rectPoly(50, 50, 990, 520), rectPoly(50, 545, 508, 1040), rectPoly(532, 545, 990, 1040), rectPoly(50, 1065, 990, 1550)];
  for (const p of polys) drawPanel(cv, p, 'color', rnd);
  const text: [number, number, number, number][] = [];
  const say = (cx: number, cy: number, lines: string[], ground: RGB | null, ink: RGB) => {
    const k = 2, lead = 20, wide = Math.max(...lines.map((l) => l.length * 6 - 1)) * k, high = (lines.length - 1) * lead + 7 * k;
    if (ground === WHITE) { cv.fillEllipse(cx, cy, wide * 0.72 + 3, high * 0.8 + 23, BLACK); cv.fillEllipse(cx, cy, wide * 0.72, high * 0.8 + 20, WHITE); }
    else if (ground) cv.rect(cx - wide / 2 - 14, cy - high / 2 - 12, cx + wide / 2 + 14, cy + high / 2 + 12, ground);
    lines.forEach((l, i) => cv.text(l, Math.round(cx - ((l.length * 6 - 1) * k) / 2), Math.round(cy - high / 2 + i * lead), k, ink));
    text.push([(cx - wide / 2) / w, (cy - high / 2) / h, (cx + wide / 2) / w, (cy + high / 2) / h]);
  };
  say(230, 140, ['WHERE DID THE', 'OTHERS GO. THEY', 'WERE HERE A', 'MOMENT AGO.'], WHITE, BLACK);
  say(560, 330, ['OVER THE HILL AND', 'DOWN TO THE RIVER.'], WHITE, BLACK);
  say(850, 150, ['THEN WE SHOULD', 'FOLLOW THEM', 'BEFORE NIGHT.'], WHITE, BLACK);
  say(200, 610, ['LATER THAT EVENING', 'BY THE OLD MILL.'], [28, 28, 34], WHITE);
  say(280, 900, ['NO!'], WHITE, BLACK);
  say(760, 660, ['I CAN SEE THE', 'LIGHT FROM UP', 'HERE. HURRY!'], WHITE, BLACK);
  cv.noise(6, rnd);
  return { name: 'lettering', rtl: false, canvas: cv, truth: polys.map((p) => bounds(p, w, h)), kind: 'panels', text };
}

export function allPages(): PageSpec[] {
  return [
    simple('grid-2x3', 1000, 1500, [2, 2, 2], 'color', 1),
    simple('rows-mixed', 1000, 1500, [1, 2, 3], 'ink', 2),
    simple('grid-2x3-rtl', 1000, 1500, [2, 2, 2], 'ink', 11, { rtl: true }),
    slanted(),
    splash(),
    fullBleed(),
    simple('black-gutters', 1000, 1500, [2, 2], 'color', 6, { bg: BLACK, palette: 'light' }),
    bubbles(),
    broken(),
    mangaStack(),
    simple('large-2x2', 1600, 2400, [2, 2], 'color', 10),
    simple('landscape-3x2', 1500, 1000, [3, 3], 'color', 12),
    mixedBleed(),
    staggered(),
    insets(),
    tilted(),
    lettering(),
  ];
}
