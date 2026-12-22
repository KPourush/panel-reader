/**
 * Finds the best straight line at any angle across a region, for panels with slanted or partly covered borders and no gutter.
 *
 *  1. every edge pixel votes for the lines that pass through it in the direction of the edge
 *  2. the lines with the most votes are checked along their whole length and fine-tuned
 *  3. a panel border is a white or black line from side to side; beams, blades and buildings mostly are not
 *
 * Lines are "flat" (y = c + s * (x - middle), |s| <= 1) or "steep" (the same with x and y swapped).
 * Slopes are steps of 0.01, so the Kotlin port (Tilt.kt) gets bit-identical results.
 */
import type { Region } from './lines.ts';
import type { Params } from './types.ts';

export interface TiltCut { steep: boolean; slope: number; c: number; mid: number; score: number }

/** The grey page and its brightness gradient (Sobel, 4x the central difference). */
export interface Gradient { g: Uint8Array; gx: Int16Array; gy: Int16Array }

export function gradient(g: Uint8Array, w: number, h: number): Gradient {
  const gx = new Int16Array(w * h), gy = new Int16Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const a = g[i - w - 1], b = g[i - w], c = g[i - w + 1], d = g[i - 1], e = g[i + 1], f = g[i + w - 1], k = g[i + w], l = g[i + w + 1];
      gx[i] = c + 2 * e + l - a - 2 * d - f;
      gy[i] = f + 2 * k + l - a - 2 * b - c;
    }
  }
  return { g, gx, gy };
}

const STEPS = 100; // slopes -1.00 .. 1.00
const SPREAD = 12; // an edge pixel votes for slopes within +-0.12 of its own
const NEAR = 0.2; // direction tolerance when checking a line

export function bestTilt(labels: Int32Array, edges: Uint8Array, gr: Gradient, w: number, h: number, r: Region, minSide: number, minRun: number, need: number, minSupport: number, minPart: number, p: Params): TiltCut | null {
  let best: TiltCut | null = null;
  for (const steep of [false, true]) {
    // u runs along the line, v across it.
    const u0 = steep ? r.y0 : r.x0, u1 = steep ? r.y1 : r.x1, v0 = steep ? r.x0 : r.y0, v1 = steep ? r.x1 : r.y1;
    const su = steep ? w : 1, sv = steep ? 1 : w;
    const along = steep ? gr.gy : gr.gx, across = steep ? gr.gx : gr.gy;
    const mid = (u0 + u1) >> 1, nv = v1 - v0 + 1, min = 4 * p.tiltContrast;
    const votes = new Int32Array((2 * STEPS + 1) * nv);
    for (let v = v0; v <= v1; v++) {
      for (let u = u0; u <= u1; u++) {
        const i = u * su + v * sv;
        if (labels[i] !== r.id) continue;
        const ga = along[i], gc = across[i];
        if (Math.abs(gc) < min || Math.abs(ga) > Math.abs(gc) * 1.2) continue;
        const k = Math.floor((-100 * ga) / gc + 0.5);
        for (let s = Math.max(-STEPS, k - SPREAD); s <= Math.min(STEPS, k + SPREAD); s++) {
          const c = v - v0 - Math.floor((s * (u - mid) + 50) / 100);
          if (c >= 0 && c < nv) votes[(s + STEPS) * nv + c]++;
        }
      }
    }
    /** Share of the line that lies on edges running its way, in long pieces; 0 if it can't be a border. */
    const check = (slope: number, c: number): number => {
      let len = 0, sup = 0, flat = 0, start = -1, last = -1, hits = 0, runFlat = 0;
      const close = () => {
        if (start >= 0 && last - start + 1 >= minRun && hits * 10 >= (last - start + 1) * 8) sup += last - start + 1; else flat += runFlat;
        start = -1; runFlat = 0;
      };
      for (let u = u0; u <= u1; u++) {
        const v = Math.floor(c + slope * (u - mid) + 0.5);
        if (v <= v0 || v >= v1 || labels[u * su + v * sv] !== r.id) continue;
        len++;
        let on = false;
        for (let d = -1; d <= 1 && !on; d++) {
          const i = u * su + (v + d) * sv, gc = across[i];
          if (Math.abs(gc) >= min && Math.abs(-along[i] - slope * gc) <= NEAR * Math.abs(gc)) on = true;
        }
        if (on) {
          if (start >= 0 && u - last > p.lineGap + 1) close();
          if (start < 0) { start = u; hits = 0; }
          last = u; hits++;
        } else if ((edges[u * su + v * sv] & 12) === 12) { if (start >= 0) runFlat++; else flat++; }
      }
      close();
      if (len < 2 * minSide || sup < minSupport * len) return 0;
      return Math.min(1, sup / (len - flat));
    };
    /** Is the line drawn like a border: white or black nearly all along? Stricter when it only cuts off a corner. */
    const border = (t: TiltCut): boolean => {
      let n = 0, white = 0, black = 0, first = -1, last = -1;
      for (let u = u0; u <= u1; u++) {
        const v = Math.floor(t.c + t.slope * (u - mid) + 0.5);
        if (v <= v0 + 4 || v >= v1 - 4 || labels[u * su + v * sv] !== r.id) continue;
        n++;
        if (first < 0) first = u;
        last = u;
        let mx = 0, mn = 255;
        for (let d = -4; d <= 4; d++) {
          const q = gr.g[u * su + (v + d) * sv];
          if (q > mx) mx = q;
          if (q < mn) mn = q;
        }
        if (mx >= 200) white++;
        if (mn <= 40) black++;
      }
      const corner = last - first + 1 < 0.9 * (u1 - u0 + 1);
      return (white >= p.tiltWhite * n && t.score >= (corner ? p.tiltCornerWhite : 0)) || (black >= p.tiltBlack * n && t.score >= (corner ? p.tiltCornerBlack : 0));
    };
    // The most-voted lines, one per neighbourhood.
    const top: { s: number; c: number; n: number }[] = [];
    const least = minSupport * minSide;
    for (let s = -STEPS; s <= STEPS; s++) {
      for (let c = 0; c < nv; c++) {
        const n = votes[(s + STEPS) * nv + c];
        if (n < least || (top.length >= p.tiltTries && n <= top[top.length - 1].n)) continue;
        const near = top.findIndex((t) => Math.abs(t.s - s) <= 6 && Math.abs(t.c - c) <= 12);
        if (near >= 0) { if (n <= top[near].n) continue; top.splice(near, 1); }
        let at = top.length;
        while (at > 0 && top[at - 1].n < n) at--;
        top.splice(at, 0, { s, c, n });
        if (top.length > p.tiltTries) top.pop();
      }
    }
    for (const t of top) {
      let score = 0, slope = 0, c = 0;
      for (let ds = -5; ds <= 5; ds++) {
        for (let dc = -3; dc <= 3; dc++) {
          const sl = (t.s * 5 + ds) / 500, cc = v0 + t.c + dc;
          const q = check(sl, cc);
          if (q > score + 1e-9) { score = q; slope = sl; c = cc; }
        }
      }
      if (score < need || (best !== null && score <= best.score + 1e-9)) continue;
      const cut: TiltCut = { steep, slope, c, mid, score };
      if (border(cut) && partsOk(labels, w, r, cut, minSide, minPart)) best = cut;
    }
  }
  return best;
}

/** Which side of the line a pixel is on. */
export function beyond(t: TiltCut, x: number, y: number): boolean {
  return t.steep ? x >= t.c + t.slope * (y - t.mid) : y >= t.c + t.slope * (x - t.mid);
}

/** Both sides must be big enough to be panels. */
function partsOk(labels: Int32Array, w: number, r: Region, t: TiltCut, minSide: number, minArea: number): boolean {
  const n = [0, 0], x0 = [r.x1, r.x1], x1 = [r.x0, r.x0], y0 = [r.y1, r.y1], y1 = [r.y0, r.y0];
  for (let y = r.y0; y <= r.y1; y++) {
    for (let x = r.x0; x <= r.x1; x++) {
      if (labels[y * w + x] !== r.id) continue;
      const k = beyond(t, x, y) ? 1 : 0;
      n[k]++;
      if (x < x0[k]) x0[k] = x;
      if (x > x1[k]) x1[k] = x;
      if (y < y0[k]) y0[k] = y;
      if (y > y1[k]) y1[k] = y;
    }
  }
  return [0, 1].every((k) => n[k] >= minArea && x1[k] - x0[k] >= minSide && y1[k] - y0[k] >= minSide);
}
