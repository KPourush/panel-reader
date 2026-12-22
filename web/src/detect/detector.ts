/**
 * Panel detector. Pure: RGBA pixels in, quads out. No DOM, no globals.
 * Ported line for line to Kotlin (android/.../detect/Detector.kt); keep them in step.
 *
 * Steps:
 *  1. downscale (box filter) so the long side is ~1000 px, convert to grey
 *  2. gutter colour = median of the outer border band
 *  3. content = pixels further than `gutterTolerance` from the gutter colour
 *  4. morphological close of the content mask (fixes thin broken borders)
 *  5. flood-fill the gutter from the page edges; everything else is a candidate
 *  6. connected components; cut "necks" (bubbles bridging a gutter)
 *  7. small blobs merge into a touching panel or are dropped
 *  8. panels that touch or overlap: split along their border lines (lines.ts); this also handles
 *     pages without any gutter
 *  9. quad from the convex hull of each panel
 */
import { convexHull, normaliseQuad, quadBounds, rectQuad, reduceToQuad } from './geometry.ts';
import { edgeMap, splitByLines, type Region } from './lines.ts';
import { gradient } from './tilt.ts';
import { orderPanels } from './order.ts';
import { DEFAULT_PARAMS, type Detection, type PageKind, type Params, type Pt, type Quad, type RgbaImage } from './types.ts';

export interface Grey { w: number; h: number; g: Uint8Array }

/** Box-filter downscale to grey. Integer maths so the Kotlin port matches exactly. */
export function toGrey(img: RgbaImage, targetLongSide: number): Grey {
  const W = img.width, H = img.height, src = img.data;
  const long = Math.max(W, H);
  const s = long > targetLongSide ? targetLongSide / long : 1;
  const w = Math.max(1, Math.round(W * s));
  const h = Math.max(1, Math.round(H * s));
  const g = new Uint8Array(w * h);
  const xs = new Int32Array(w + 1);
  for (let x = 0; x <= w; x++) xs[x] = Math.floor((x * W) / w);
  for (let y = 0; y < h; y++) {
    const sy0 = Math.floor((y * H) / h);
    const sy1 = Math.max(sy0 + 1, Math.floor(((y + 1) * H) / h));
    for (let x = 0; x < w; x++) {
      const sx0 = xs[x];
      const sx1 = Math.max(sx0 + 1, xs[x + 1]);
      let sum = 0;
      for (let yy = sy0; yy < sy1; yy++) {
        let o = (yy * W + sx0) * 4;
        for (let xx = sx0; xx < sx1; xx++) {
          sum += Math.floor((299 * src[o] + 587 * src[o + 1] + 114 * src[o + 2] + 500) / 1000);
          o += 4;
        }
      }
      const n = (sy1 - sy0) * (sx1 - sx0);
      g[y * w + x] = Math.floor((sum + Math.floor(n / 2)) / n);
    }
  }
  return { w, h, g };
}

export type GutterMode = 'full' | 'partial' | 'none';

/**
 * Gutter colour from the outer border band.
 *  - 'full': most of the border is one colour (the median), the usual case; any colour works.
 *  - 'partial': the border is mixed (art bleeds off some edges), but a good share of it is
 *    near-white or near-black paper; that paper colour is the gutter.
 *  - 'none': no gutter colour found.
 */
export function estimateGutter(grey: Grey, p: Params): { level: number; agreement: number; mode: GutterMode } {
  const { w, h, g } = grey;
  const tol = p.gutterTolerance;
  const hist = new Int32Array(256);
  let total = 0;
  const b = Math.max(1, Math.min(p.borderBand, Math.floor(Math.min(w, h) / 4)));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (x < b || y < b || x >= w - b || y >= h - b) {
        hist[g[y * w + x]]++;
        total++;
      }
    }
  }
  if (total === 0) return { level: 0, agreement: 0, mode: 'none' };
  const level = medianOf(hist, 0, 255);
  // A mid-tone level is only a gutter if the border is really flat; otherwise it is just art.
  const paper = level >= p.paperLevel || level <= 255 - p.paperLevel;
  const near = paper ? tol : p.colorGutterTolerance;
  let agree = 0;
  for (let v = Math.max(0, level - near); v <= Math.min(255, level + near); v++) agree += hist[v];
  if (agree / total >= p.minBorderAgreement) return { level, agreement: agree / total, mode: 'full' };
  let white = 0, black = 0;
  for (let v = p.paperLevel; v < 256; v++) white += hist[v];
  for (let v = 0; v <= 255 - p.paperLevel; v++) black += hist[v];
  const useWhite = white >= black;
  const frac = (useWhite ? white : black) / total;
  if (frac >= p.minPartialAgreement) {
    const lv = useWhite ? medianOf(hist, p.paperLevel, 255) : medianOf(hist, 0, 255 - p.paperLevel);
    return { level: lv, agreement: frac, mode: 'partial' };
  }
  return { level, agreement: agree / total, mode: 'none' };
}

function medianOf(hist: Int32Array, lo: number, hi: number): number {
  let n = 0;
  for (let v = lo; v <= hi; v++) n += hist[v];
  let acc = 0;
  for (let v = lo; v <= hi; v++) {
    acc += hist[v];
    if (acc * 2 >= n) return v;
  }
  return hi;
}

/** Binary dilation with a (2r+1)^2 square; outside the image counts as 0. */
export function dilate(m: Uint8Array, w: number, h: number, r: number): Uint8Array {
  return boxFilter(m, w, h, r, true);
}

/** Binary erosion with a (2r+1)^2 square; outside the image counts as 1. */
export function erode(m: Uint8Array, w: number, h: number, r: number): Uint8Array {
  return boxFilter(m, w, h, r, false);
}

function boxFilter(m: Uint8Array, w: number, h: number, r: number, isDilate: boolean): Uint8Array {
  const tmp = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);
  const pre = new Int32Array(Math.max(w, h) + 1);
  // horizontal pass
  for (let y = 0; y < h; y++) {
    pre[0] = 0;
    for (let x = 0; x < w; x++) pre[x + 1] = pre[x] + m[y * w + x];
    for (let x = 0; x < w; x++) {
      const a = Math.max(0, x - r), b = Math.min(w - 1, x + r);
      const ones = pre[b + 1] - pre[a];
      tmp[y * w + x] = isDilate ? (ones > 0 ? 1 : 0) : (ones === b - a + 1 ? 1 : 0);
    }
  }
  // vertical pass
  for (let x = 0; x < w; x++) {
    pre[0] = 0;
    for (let y = 0; y < h; y++) pre[y + 1] = pre[y] + tmp[y * w + x];
    for (let y = 0; y < h; y++) {
      const a = Math.max(0, y - r), b = Math.min(h - 1, y + r);
      const ones = pre[b + 1] - pre[a];
      out[y * w + x] = isDilate ? (ones > 0 ? 1 : 0) : (ones === b - a + 1 ? 1 : 0);
    }
  }
  return out;
}

/** 4-connected flood fill of gutter (mask==0) pixels from all page-edge pixels. Returns 1 = outside. */
export function floodGutter(content: Uint8Array, w: number, h: number): Uint8Array {
  const outside = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let qh = 0, qt = 0;
  const seed = (i: number) => {
    if (content[i] === 0 && outside[i] === 0) {
      outside[i] = 1;
      queue[qt++] = i;
    }
  };
  for (let x = 0; x < w; x++) {
    seed(x);
    seed((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    seed(y * w);
    seed(y * w + w - 1);
  }
  while (qh < qt) {
    const i = queue[qh++];
    const x = i % w, y = (i - x) / w;
    if (x > 0) seed(i - 1);
    if (x < w - 1) seed(i + 1);
    if (y > 0) seed(i - w);
    if (y < h - 1) seed(i + w);
  }
  return outside;
}

export interface Blob { id: number; area: number; x0: number; y0: number; x1: number; y1: number }

/** 4-connected components of non-outside pixels. labels[i] = blob id (1-based), 0 = outside. */
export function label(outside: Uint8Array, w: number, h: number): { labels: Int32Array; blobs: Blob[] } {
  const labels = new Int32Array(w * h);
  const queue = new Int32Array(w * h);
  const blobs: Blob[] = [];
  let next = 1;
  for (let start = 0; start < w * h; start++) {
    if (outside[start] === 1 || labels[start] !== 0) continue;
    const id = next++;
    const b: Blob = { id, area: 0, x0: w, y0: h, x1: -1, y1: -1 };
    let qh = 0, qt = 0;
    labels[start] = id;
    queue[qt++] = start;
    while (qh < qt) {
      const i = queue[qh++];
      const x = i % w, y = (i - x) / w;
      b.area++;
      if (x < b.x0) b.x0 = x;
      if (x > b.x1) b.x1 = x;
      if (y < b.y0) b.y0 = y;
      if (y > b.y1) b.y1 = y;
      if (x > 0 && outside[i - 1] === 0 && labels[i - 1] === 0) { labels[i - 1] = id; queue[qt++] = i - 1; }
      if (x < w - 1 && outside[i + 1] === 0 && labels[i + 1] === 0) { labels[i + 1] = id; queue[qt++] = i + 1; }
      if (y > 0 && outside[i - w] === 0 && labels[i - w] === 0) { labels[i - w] = id; queue[qt++] = i - w; }
      if (y < h - 1 && outside[i + w] === 0 && labels[i + w] === 0) { labels[i + w] = id; queue[qt++] = i + w; }
    }
    blobs.push(b);
  }
  return { labels, blobs };
}

/** Recompute area and bounds of a blob by scanning a region of the label map. */
function rescan(labels: Int32Array, w: number, b: Blob, rx0: number, ry0: number, rx1: number, ry1: number): void {
  b.area = 0;
  b.x0 = rx1 + 1; b.y0 = ry1 + 1; b.x1 = rx0 - 1; b.y1 = ry0 - 1;
  for (let y = ry0; y <= ry1; y++) {
    for (let x = rx0; x <= rx1; x++) {
      if (labels[y * w + x] === b.id) {
        b.area++;
        if (x < b.x0) b.x0 = x;
        if (x > b.x1) b.x1 = x;
        if (y < b.y0) b.y0 = y;
        if (y > b.y1) b.y1 = y;
      }
    }
  }
}

/**
 * Find the deepest "neck" in an occupancy profile: a position whose occupancy is small
 * compared to the largest occupancy within `win` on both sides. Returns [pos, ratio].
 */
export function findNeck(occ: Int32Array, win: number): [number, number] {
  const n = occ.length;
  let bestPos = -1;
  let bestRatio = Infinity;
  let runEnd = -1;
  for (let p = 1; p < n - 1; p++) {
    let lmax = 0, rmax = 0;
    for (let k = Math.max(0, p - win); k < p; k++) if (occ[k] > lmax) lmax = occ[k];
    for (let k = p + 1; k <= Math.min(n - 1, p + win); k++) if (occ[k] > rmax) rmax = occ[k];
    const ref = Math.min(lmax, rmax);
    if (ref <= 0) continue;
    const ratio = occ[p] / ref;
    if (ratio < bestRatio - 1e-12) {
      bestRatio = ratio;
      bestPos = p;
      runEnd = p;
    } else if (Math.abs(ratio - bestRatio) <= 1e-12 && runEnd === p - 1) {
      runEnd = p; // extend a flat run of equally deep positions
    }
  }
  if (bestPos < 0) return [-1, Infinity];
  return [Math.floor((bestPos + runEnd) / 2), bestRatio];
}

/** Try to cut a blob at a neck (e.g. a speech bubble bridging a gutter). Returns the new blob or null. */
function splitBlob(labels: Int32Array, w: number, b: Blob, newId: number, p: Params, minSide: number, win: number): Blob | null {
  const bw = b.x1 - b.x0 + 1, bh = b.y1 - b.y0 + 1;
  if (bw < 3 || bh < 3) return null;
  const rowOcc = new Int32Array(bh);
  const colOcc = new Int32Array(bw);
  for (let y = b.y0; y <= b.y1; y++) {
    for (let x = b.x0; x <= b.x1; x++) {
      if (labels[y * w + x] === b.id) {
        rowOcc[y - b.y0]++;
        colOcc[x - b.x0]++;
      }
    }
  }
  const [rp, rr] = findNeck(rowOcc, win);
  const [cp, cr] = findNeck(colOcc, win);
  const horizontal = rr <= cr;
  const pos = horizontal ? rp : cp;
  const ratio = horizontal ? rr : cr;
  if (pos < 0 || ratio >= p.splitRatio) return null;
  const occ = horizontal ? rowOcc : colOcc;
  let before = 0;
  for (let k = 0; k < pos; k++) before += occ[k];
  const after = b.area - before;
  if (before < minSide || after < minSide) return null;
  const nb: Blob = { id: newId, area: 0, x0: 0, y0: 0, x1: 0, y1: 0 };
  for (let y = b.y0; y <= b.y1; y++) {
    for (let x = b.x0; x <= b.x1; x++) {
      const i = y * w + x;
      if (labels[i] !== b.id) continue;
      const k = horizontal ? y - b.y0 : x - b.x0;
      if (k >= pos) labels[i] = newId;
    }
  }
  const rx0 = b.x0, ry0 = b.y0, rx1 = b.x1, ry1 = b.y1;
  rescan(labels, w, b, rx0, ry0, rx1, ry1);
  rescan(labels, w, nb, rx0, ry0, rx1, ry1);
  return nb;
}

function boxGap(a: Blob, b: Blob): number {
  const dx = Math.max(0, Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1) - 1);
  const dy = Math.max(0, Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1) - 1);
  return Math.max(dx, dy);
}

/** Quad around a blob, from the convex hull of its pixel corners. Normalised by w,h. */
function blobQuad(labels: Int32Array, w: number, h: number, b: Region, minCover: number): Quad | null {
  const pts: Pt[] = [];
  for (let y = b.y0; y <= b.y1; y++) {
    let xl = -1, xr = -1;
    for (let x = b.x0; x <= b.x1; x++) {
      if (labels[y * w + x] === b.id) {
        if (xl < 0) xl = x;
        xr = x;
      }
    }
    if (xl < 0) continue;
    pts.push([xl, y], [xr + 1, y], [xl, y + 1], [xr + 1, y + 1]);
  }
  const hull = convexHull(pts);
  const q = hull.length >= 4 ? reduceToQuad(hull) : null;
  const poly: Pt[] = q && q.length === 4 ? q : [[b.x0, b.y0], [b.x1 + 1, b.y0], [b.x1 + 1, b.y1 + 1], [b.x0, b.y1 + 1]];
  const norm = normaliseQuad(poly.map(([x, y]) => [clamp01(x / w), clamp01(y / h)] as Pt));
  // An L-shaped or ragged blob can get a quad that cuts through it: null then.
  let own = 0, inside = 0;
  for (let y = b.y0; y <= b.y1; y += 2) {
    for (let x = b.x0; x <= b.x1; x += 2) {
      if (labels[y * w + x] !== b.id) continue;
      own++;
      if (insideQuad(norm, (x + 0.5) / w, (y + 0.5) / h)) inside++;
    }
  }
  return inside >= minCover * own ? norm : null;
}

function insideQuad(q: Quad, x: number, y: number): boolean {
  let c = false;
  for (let i = 0, j = 3; i < 4; j = i++) {
    const a = q[i], b = q[j];
    if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}

/** Largest pairwise overlap, as a fraction of the smaller quad, sampled on a 100x100 grid. */
export function maxOverlap(quads: Quad[]): number {
  const N = 100;
  const counts = new Int32Array(quads.length);
  const pair = new Int32Array(quads.length * quads.length);
  const hit: number[] = [];
  for (let gy = 0; gy < N; gy++) {
    for (let gx = 0; gx < N; gx++) {
      const x = (gx + 0.5) / N, y = (gy + 0.5) / N;
      hit.length = 0;
      for (let i = 0; i < quads.length; i++) if (insideQuad(quads[i], x, y)) { counts[i]++; hit.push(i); }
      for (let a = 0; a < hit.length; a++) for (let b = a + 1; b < hit.length; b++) pair[hit[a] * quads.length + hit[b]]++;
    }
  }
  let worst = 0;
  for (let i = 0; i < quads.length; i++) {
    for (let j = i + 1; j < quads.length; j++) {
      const m = Math.min(counts[i], counts[j]);
      if (m > 0) worst = Math.max(worst, pair[i * quads.length + j] / m);
    }
  }
  return worst;
}

function quadArea(q: Quad): number {
  let s = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Detect panel regions. Quads come back in detection order; use orderPanels for reading order. */
export function detectRegions(img: RgbaImage, params: Partial<Params> = {}): Detection {
  const p: Params = { ...DEFAULT_PARAMS, ...params };
  const grey = toGrey(img, p.targetLongSide);
  const { w, h, g } = grey;
  const full = rectQuad(0, 0, 1, 1);
  const gut = estimateGutter(grey, p);
  /** No usable gutter: the whole page is one region; only border lines can split it. */
  const wholePage = (kind: PageKind): Detection => {
    const parts = splitAll(new Int32Array(w * h).fill(1), g, w, h, [{ id: 1, x0: 0, y0: 0, x1: w - 1, y1: h - 1 }], 2, gut.level, p);
    return parts.length > 1 ? { quads: parts, kind: 'panels', gutter: gut.level } : { quads: [full], kind, gutter: gut.level };
  };
  if (gut.mode === 'none') return wholePage('no-gutter');

  const content = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) content[i] = Math.abs(g[i] - gut.level) > p.gutterTolerance ? 1 : 0;
  const closed = p.closeRadius > 0 ? erode(dilate(content, w, h, p.closeRadius), w, h, p.closeRadius) : content;
  const outside = floodGutter(closed, w, h);
  const { labels, blobs } = label(outside, w, h);

  const pageArea = w * h;
  const minArea = p.minPanelFraction * pageArea;
  const win = Math.max(2, Math.round(p.splitWindowFraction * Math.max(w, h)));
  let nextId = blobs.length + 1;

  // Cut necks in large blobs.
  const work = blobs.filter((b) => b.area >= 4 * minArea);
  const done: Blob[] = blobs.filter((b) => b.area < 4 * minArea);
  let splits = 0;
  while (work.length > 0) {
    const b = work.pop()!;
    const nb = splits < p.maxSplits ? splitBlob(labels, w, b, nextId, p, 2 * minArea, win) : null;
    if (nb) {
      nextId++;
      splits++;
      work.push(b, nb);
    } else {
      done.push(b);
    }
  }

  const big = done.filter((b) => b.area >= minArea).sort((a, b) => a.id - b.id);
  const small = done.filter((b) => b.area < minArea);
  if (big.length === 0) return { quads: [full], kind: 'empty', gutter: gut.level };

  // Small blobs: merge into a touching panel, otherwise drop.
  const touch = p.touchFraction * Math.max(w, h);
  for (const s of small) {
    let target: Blob | null = null;
    let bestGap = Infinity;
    for (const b of big) {
      const gap = boxGap(s, b);
      if (gap <= touch && gap < bestGap) {
        bestGap = gap;
        target = b;
      }
    }
    if (!target) continue;
    for (let y = s.y0; y <= s.y1; y++) {
      for (let x = s.x0; x <= s.x1; x++) {
        if (labels[y * w + x] === s.id) labels[y * w + x] = target.id;
      }
    }
    target.area += s.area;
    target.x0 = Math.min(target.x0, s.x0);
    target.y0 = Math.min(target.y0, s.y0);
    target.x1 = Math.max(target.x1, s.x1);
    target.y1 = Math.max(target.y1, s.y1);
  }

  if (gut.mode === 'partial') {
    // On a mixed page the "gutter" may really be white/black areas of the art. Only trust the
    // result if it is several solid, panel-like blobs; otherwise start from the whole page.
    if (big.length < 2) return wholePage('no-gutter');
    const quads = big.map((b) => blobQuad(labels, w, h, b, 0)!);
    for (let i = 0; i < big.length; i++) {
      const qa = Math.abs(quadArea(quads[i])) * w * h;
      if (qa <= 0 || big[i].area / qa < p.minPartialSolidity) return wholePage('no-gutter');
    }
    if (maxOverlap(quads) > p.maxPartialOverlap) return wholePage('no-gutter');
  }
  let quads = splitAll(labels, g, w, h, big, nextId, gut.level, p);
  const splash = quads.length === 1 && big.some((b) => b.area > p.splashFraction * pageArea);
  if (quads.length === 1) {
    // A mid-tone "gutter" with one panel in it is more likely flat art reaching the page edge.
    if (!splash && gut.level < p.paperLevel && gut.level > 255 - p.paperLevel) return wholePage('no-gutter');
    const b = quadBounds(quads[0]);
    // One small panel on a page usually has a title or caption beside it: show the whole page.
    quads = [(b.x1 - b.x0) * (b.y1 - b.y0) < p.minSinglePanel ? full : rectQuad(b.x0, b.y0, b.x1, b.y1)];
  }
  return { quads, kind: splash ? 'splash' : 'panels', gutter: gut.level };
}

/** Split every region along border lines and return one quad per part. */
function splitAll(labels: Int32Array, g: Uint8Array, w: number, h: number, regions: Region[], firstId: number, gutter: number, p: Params): Quad[] {
  const edges = edgeMap(g, w, h, p);
  const gr = gradient(g, w, h);
  let id = firstId;
  const quads: Quad[] = [];
  const ragged: Quad[] = [];
  for (const r of regions) {
    const parts = splitByLines(labels, edges, gr, w, h, { id: r.id, x0: r.x0, y0: r.y0, x1: r.x1, y1: r.y1 }, () => id++, p);
    for (const q of parts) {
      const box = rectQuad(q.x0 / w, q.y0 / h, (q.x1 + 1) / w, (q.y1 + 1) / h);
      if (parts.length > 1) {
        // Parts were cut along lines, so their boxes fit (tilted ones: their corners).
        if (!isBlank(labels, edges, w, q, p)) quads.push((q.tilted && blobQuad(labels, w, h, q, p.minQuadCover)) || box);
        continue;
      }
      // Untouched blobs keep their own shape, unless it is not panel-like.
      const quad = blobQuad(labels, w, h, q, p.minQuadCover);
      if (quad !== null && Math.abs(quadArea(quad)) >= p.minQuadFill * quadArea(box)) {
        let own = 0;
        for (let y = q.y0; y <= q.y1; y++) for (let x = q.x0; x <= q.x1; x++) if (labels[y * w + x] === q.id) own++;
        if (own >= p.minQuadSolid * Math.abs(quadArea(quad)) * w * h) quads.push(Math.abs(quadArea(quad)) >= p.straightFill * quadArea(box) ? box : quad);
        else ragged.push(box);
      } else ragged.push(box);
    }
  }
  // Pieces of one borderless panel (art and balloons on white paper) overlap: join them.
  for (let i = 0; i < ragged.length && gutter >= p.paperLevel; i++) {
    for (let j = i + 1; j < ragged.length; j++) {
      const a = ragged[i], b = ragged[j];
      const ox = Math.min(a[2][0], b[2][0]) - Math.max(a[0][0], b[0][0]), oy = Math.min(a[2][1], b[2][1]) - Math.max(a[0][1], b[0][1]);
      if (ox <= 0 || oy <= 0 || ox * oy < 0.4 * Math.min(quadArea(a), quadArea(b))) continue;
      ragged[i] = rectQuad(Math.min(a[0][0], b[0][0]), Math.min(a[0][1], b[0][1]), Math.max(a[2][0], b[2][0]), Math.max(a[2][1], b[2][1]));
      ragged.splice(j, 1);
      j = i;
    }
  }
  const all = quads.concat(ragged);
  return all.length > 0 ? all : [rectQuad(0, 0, 1, 1)];
}

function isBlank(labels: Int32Array, edges: Uint8Array, w: number, r: Region, p: Params): boolean {
  let own = 0, flat = 0;
  for (let y = r.y0; y <= r.y1; y++) {
    for (let x = r.x0; x <= r.x1; x++) {
      if (labels[y * w + x] !== r.id) continue;
      own++;
      if ((edges[y * w + x] & 12) === 12) flat++;
    }
  }
  return flat >= p.blankFraction * own;
}

/** Image pixels in, quads in reading order out. */
export function detectPanels(img: RgbaImage, opts: { rtl?: boolean; params?: Partial<Params> } = {}): Quad[] {
  const det = detectRegions(img, opts.params);
  return orderPanels(det.quads, !!opts.rtl, opts.params?.orderSlack ?? DEFAULT_PARAMS.orderSlack);
}
