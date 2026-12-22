/**
 * Splits regions whose panels touch or overlap, using the panels' straight border lines.
 * The gutter flood fill can't separate those: there is no gutter between them.
 *
 *  1. mark pixels on long, straight, axis-aligned edges
 *  2. cut a region along the best line that runs (almost) all the way across it; repeat
 *  3. when no such line is left, lift out an inset: a rectangle with border lines on all sides
 *  4. then try tilted lines (tilt.ts)
 *
 * Ported line for line to Kotlin (android/.../detect/Lines.kt); keep them in step.
 */
import { type Gradient, beyond, bestTilt } from './tilt.ts';
import type { Params } from './types.ts';

/** A region of the label map: all pixels with this id, inside the box (inclusive bounds). */
export interface Region { id: number; x0: number; y0: number; x1: number; y1: number; tilted?: boolean }

/**
 * Edge support per pixel. bit 1: on a vertical line, bit 2: on a horizontal line,
 * bit 4 / 8: flat black or white across the vertical / horizontal direction (says nothing either way).
 */
export function edgeMap(g: Uint8Array, w: number, h: number, p: Params): Uint8Array {
  const out = new Uint8Array(w * h);
  const minRun = Math.max(8, Math.round(p.lineRunFraction * Math.max(w, h)));
  markLines(g, w, h, 1, w, minRun, p, out, 1, 4);
  markLines(g, h, w, w, 1, minRun, p, out, 2, 8);
  return out;
}

/** One direction. `a` runs across the line, `b` along it; sa / sb are their index steps. */
function markLines(g: Uint8Array, na: number, nb: number, sa: number, sb: number, minRun: number, p: Params, out: Uint8Array, bit: number, flatBit: number): void {
  const reach = p.lineReach, flat = 4;
  for (let a = 0; a < na; a++) {
    const lo = Math.max(0, a - 1), hi = Math.min(na - 1, a + 1);
    let start = -1, last = -1, hits = 0;
    for (let b = 0; b <= nb; b++) {
      const on = b < nb && Math.abs(g[hi * sa + b * sb] - g[lo * sa + b * sb]) >= p.lineContrast;
      if (on) {
        if (start < 0) { start = b; hits = 0; }
        last = b;
        hits++;
      } else if (start >= 0 && (b === nb || b - last > p.lineGap)) {
        if (last - start + 1 >= minRun && hits * 10 >= (last - start + 1) * 8) {
          for (let k = Math.max(0, a - reach); k <= Math.min(na - 1, a + reach); k++) {
            for (let c = start; c <= last; c++) out[k * sa + c * sb] |= bit;
          }
        }
        start = -1;
      }
    }
  }
  for (let b = 0; b < nb; b++) {
    for (let a = 0; a < na; a++) {
      let mn = 255, mx = 0;
      for (let k = Math.max(0, a - flat); k <= Math.min(na - 1, a + flat); k++) {
        const v = g[k * sa + b * sb];
        if (v < mn) mn = v;
        if (v > mx) mx = v;
      }
      if (mx <= 48 || mn >= 224) out[a * sa + b * sb] |= flatBit;
    }
  }
}

interface Cut { vertical: boolean; pos: number; score: number }

/** Best line across the region, or null. */
function bestCut(labels: Int32Array, edges: Uint8Array, w: number, r: Region, minSide: number, need: number, minSupport: number): Cut | null {
  const bw = r.x1 - r.x0 + 1, bh = r.y1 - r.y0 + 1;
  const vLen = new Int32Array(bw), vSup = new Int32Array(bw), vFlat = new Int32Array(bw);
  const hLen = new Int32Array(bh), hSup = new Int32Array(bh), hFlat = new Int32Array(bh);
  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++) {
      const i = (y + r.y0) * w + x + r.x0;
      if (labels[i] !== r.id) continue;
      const e = edges[i];
      vLen[x]++; hLen[y]++;
      if (e & 1) vSup[x]++; else if (e & 4) vFlat[x]++;
      if (e & 2) hSup[y]++; else if (e & 8) hFlat[y]++;
    }
  }
  let best: Cut | null = null;
  const scan = (len: Int32Array, sup: Int32Array, flat: Int32Array, n: number, vertical: boolean) => {
    let top = 0, first = -1, lastPos = -1;
    for (let k = minSide; k < n - minSide; k++) {
      if (len[k] < minSide) continue;
      if (sup[k] < minSupport * len[k]) continue;
      const score = sup[k] / (len[k] - flat[k]);
      if (score > top + 1e-9) { top = score; first = k; lastPos = k; }
      else if (Math.abs(score - top) <= 1e-9 && lastPos === k - 1) lastPos = k;
    }
    if (first >= 0 && top >= need && (best === null || top > best.score + 1e-9)) best = { vertical, pos: Math.floor((first + lastPos) / 2), score: top };
  };
  scan(hLen, hSup, hFlat, bh, false);
  scan(vLen, vSup, vFlat, bw, true);
  return best;
}

interface Seg { pos: number; a: number; b: number }

/** Straight segments inside a region, longest first, near-duplicates removed. */
function segments(labels: Int32Array, edges: Uint8Array, w: number, r: Region, vertical: boolean, minLen: number, p: Params): Seg[] {
  const bit = vertical ? 1 : 2;
  const a0 = vertical ? r.x0 : r.y0, a1 = vertical ? r.x1 : r.y1, b0 = vertical ? r.y0 : r.x0, b1 = vertical ? r.y1 : r.x1;
  const all: Seg[] = [];
  for (let a = a0; a <= a1; a++) {
    let start = -1, last = -1;
    for (let b = b0; b <= b1 + 1; b++) {
      const i = vertical ? b * w + a : a * w + b;
      const on = b <= b1 && labels[i] === r.id && (edges[i] & bit) !== 0;
      if (on) { if (start < 0) start = b; last = b; }
      else if (start >= 0 && (b > b1 || b - last > minLen / 4)) {
        if (last - start + 1 >= minLen) all.push({ pos: a, a: start, b: last });
        start = -1;
      }
    }
  }
  all.sort((s, t) => (t.b - t.a) - (s.b - s.a) || s.pos - t.pos || s.a - t.a);
  const keep: Seg[] = [];
  for (const s of all) {
    if (keep.length >= p.maxInsetLines) break;
    if (!keep.some((k) => Math.abs(k.pos - s.pos) <= 2 * p.lineReach + 1 && s.a >= k.a - 6 && s.b <= k.b + 6)) keep.push(s);
  }
  return keep.sort((s, t) => s.pos - t.pos || s.a - t.a);
}

/** Best-supported rectangle inside the region with border lines (or the region's own edge) on all four sides; size breaks near-ties. */
function bestInset(labels: Int32Array, edges: Uint8Array, w: number, r: Region, pageArea: number, minSide: number, need: number, p: Params): Region | null {
  const bw = r.x1 - r.x0 + 1, bh = r.y1 - r.y0 + 1;
  const vs = segments(labels, edges, w, r, true, minSide, p), hs = segments(labels, edges, w, r, false, minSide, p);
  if (vs.length === 0 || hs.length === 0) return null;
  const xs = [r.x0, ...vs.map((s) => s.pos), r.x1], ys = [r.y0, ...hs.map((s) => s.pos), r.y1];
  /** Share of a side that lies on a line (or on flat black/white, which counts half). */
  const side = (vertical: boolean, pos: number, a: number, b: number): number => {
    if (vertical ? pos <= r.x0 + 3 || pos >= r.x1 - 3 : pos <= r.y0 + 3 || pos >= r.y1 - 3) return 1;
    let sup = 0;
    for (let k = a; k <= b; k++) {
      const e = edges[vertical ? k * w + pos : pos * w + k];
      if (e & (vertical ? 1 : 2)) sup += 2; else if (e & (vertical ? 4 : 8)) sup += 1;
    }
    return sup / (2 * (b - a + 1));
  };
  let best: Region | null = null, bestRank = 0;
  for (let i = 0; i < xs.length; i++) {
    for (let j = i + 1; j < xs.length; j++) {
      const rw = xs[j] - xs[i] + 1;
      if (rw < minSide) continue;
      for (let k = 0; k < ys.length; k++) {
        for (let l = k + 1; l < ys.length; l++) {
          const rh = ys[l] - ys[k] + 1, area = rw * rh;
          if (rh < minSide || area < p.minInsetFraction * pageArea || area > p.maxInsetShare * bw * bh) continue;
          let outer = 0;
          if (xs[i] <= r.x0 + 3) outer++;
          if (xs[j] >= r.x1 - 3) outer++;
          if (ys[k] <= r.y0 + 3) outer++;
          if (ys[l] >= r.y1 - 3) outer++;
          if (outer > 2) continue;
          const left = side(true, xs[i], ys[k], ys[l]), right = side(true, xs[j], ys[k], ys[l]);
          if (left < need || right < need) continue;
          const top = side(false, ys[k], xs[i], xs[j]), bottom = side(false, ys[l], xs[i], xs[j]);
          if (top < need || bottom < need) continue;
          const rank = left + right + top + bottom + p.insetSizeWeight * area / pageArea;
          if (rank <= bestRank + 1e-9) continue;
          let own = 0;
          for (let y = ys[k]; y <= ys[l]; y++) for (let x = xs[i]; x <= xs[j]; x++) if (labels[y * w + x] === r.id) own++;
          if (own < 0.8 * area) continue;
          bestRank = rank;
          best = { id: 0, x0: xs[i], y0: ys[k], x1: xs[j], y1: ys[l] };
        }
      }
    }
  }
  return best;
}

/** Tight bounds of the region's pixels; false if there are none. */
function tighten(labels: Int32Array, w: number, r: Region): boolean {
  let x0 = r.x1 + 1, y0 = r.y1 + 1, x1 = r.x0 - 1, y1 = r.y0 - 1;
  for (let y = r.y0; y <= r.y1; y++) {
    for (let x = r.x0; x <= r.x1; x++) {
      if (labels[y * w + x] !== r.id) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  r.x0 = x0; r.y0 = y0; r.x1 = x1; r.y1 = y1;
  return x1 >= x0;
}

/** Split one region. Pixels get new ids in `labels`; returns the parts. */
export function splitByLines(labels: Int32Array, edges: Uint8Array, gr: Gradient, w: number, h: number, start: Region, nextId: () => number, p: Params): Region[] {
  const long = Math.max(w, h);
  const minSide = Math.round(p.minCutSide * long), minInset = Math.round(p.minInsetSide * long);
  const minRun = Math.max(8, Math.round(p.lineRunFraction * long));
  const done: Region[] = [];
  const work: Region[] = [start];
  let steps = 0;
  while (work.length > 0) {
    const r = work.pop()!;
    if (!tighten(labels, w, r)) continue;
    if (steps++ >= p.maxLineSplits) { done.push(r); continue; }
    // A small region is probably one panel already: ask for a cleaner line there.
    const share = ((r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1)) / (w * h);
    const page = share >= p.splashFraction;
    const need = page ? p.cutScorePage : share >= p.largeRegion ? p.cutScore : p.cutScoreSmall;
    const cut = bestCut(labels, edges, w, r, minSide, need, page ? p.cutMinSupportPage : p.cutMinSupport);
    if (cut) {
      const id = nextId();
      for (let y = r.y0; y <= r.y1; y++) {
        for (let x = r.x0; x <= r.x1; x++) {
          const i = y * w + x;
          if (labels[i] === r.id && (cut.vertical ? x - r.x0 : y - r.y0) >= cut.pos) labels[i] = id;
        }
      }
      work.push({ ...r }, { ...r, id });
      continue;
    }
    const ins = share >= p.minInsetRegion ? bestInset(labels, edges, w, r, w * h, minInset, page ? p.insetScorePage : p.insetScore, p) : null;
    if (ins) {
      const id = nextId();
      for (let y = ins.y0; y <= ins.y1; y++) for (let x = ins.x0; x <= ins.x1; x++) if (labels[y * w + x] === r.id) labels[y * w + x] = id;
      work.push({ ...r }, { ...ins, id });
      continue;
    }
    const tilt = share >= p.minTiltRegion ? bestTilt(labels, edges, gr, w, h, r, minSide, minRun, page ? p.tiltScorePage : share >= p.largeRegion ? p.tiltScore : p.tiltScoreSmall, page ? p.tiltMinSupportPage : p.tiltMinSupport, Math.max(p.minTiltPart, (page ? 0 : p.minTiltShare) * share) * w * h, p) : null;
    if (tilt) {
      const id = nextId();
      for (let y = r.y0; y <= r.y1; y++) for (let x = r.x0; x <= r.x1; x++) if (labels[y * w + x] === r.id && beyond(tilt, x, y)) labels[y * w + x] = id;
      work.push({ ...r, tilted: true }, { ...r, id, tilted: true });
      continue;
    }
    done.push(r);
  }
  return done;
}
