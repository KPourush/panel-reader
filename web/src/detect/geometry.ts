import type { Pt, Quad } from './types.ts';

/** Andrew's monotone chain. Returns the hull without collinear points. */
export function convexHull(points: Pt[]): Pt[] {
  const pts = points.slice().sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
  if (pts.length < 3) return pts;
  const cross = (o: Pt, a: Pt, b: Pt) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: Pt[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Pt[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/** Signed area; positive when the polygon is clockwise on screen (y pointing down). */
export function signedArea(poly: Pt[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

/**
 * Shrink a convex polygon to an enclosing quad by repeatedly removing the edge
 * whose removal adds the least area (its two neighbouring edges are extended
 * until they meet). Greedy approximation of the minimum-area enclosing quad.
 */
export function reduceToQuad(hull: Pt[]): Pt[] | null {
  const poly = hull.slice();
  if (poly.length < 3) return null;
  while (poly.length > 4) {
    const n = poly.length;
    let best = -1;
    let bestArea = Infinity;
    let bestPt: Pt = [0, 0];
    for (let i = 0; i < n; i++) {
      const a = poly[(i - 1 + n) % n];
      const b = poly[i];
      const c = poly[(i + 1) % n];
      const d = poly[(i + 2) % n];
      // b + t*(b-a) = c + s*(c-d)
      const ux = b[0] - a[0], uy = b[1] - a[1];
      const vx = c[0] - d[0], vy = c[1] - d[1];
      const den = ux * vy - uy * vx;
      if (Math.abs(den) < 1e-12) continue;
      const wx = c[0] - b[0], wy = c[1] - b[1];
      const t = (wx * vy - wy * vx) / den;
      const s = (wx * uy - wy * ux) / den;
      if (t < -1e-9 || s < -1e-9) continue;
      const px = b[0] + t * ux, py = b[1] + t * uy;
      const area = Math.abs((c[0] - b[0]) * (py - b[1]) - (c[1] - b[1]) * (px - b[0])) / 2;
      if (area < bestArea) {
        bestArea = area;
        best = i;
        bestPt = [px, py];
      }
    }
    if (best < 0) return null;
    if (best === n - 1) {
      // edge from last vertex to first: replace both ends
      poly.splice(n - 1, 1);
      poly.splice(0, 1, bestPt);
    } else {
      poly.splice(best, 2, bestPt);
    }
  }
  return poly;
}

/** Make a quad clockwise on screen, starting at the corner with the smallest x+y. */
export function normaliseQuad(poly: Pt[]): Quad {
  let p = poly.slice(0, 4);
  while (p.length < 4) p.push(p[p.length - 1]);
  if (signedArea(p) < 0) p.reverse();
  let start = 0;
  for (let i = 1; i < 4; i++) {
    if (p[i][0] + p[i][1] < p[start][0] + p[start][1] - 1e-12) start = i;
  }
  p = p.slice(start).concat(p.slice(0, start));
  return [p[0], p[1], p[2], p[3]];
}

export function rectQuad(x0: number, y0: number, x1: number, y1: number): Quad {
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
}

export interface Box { x0: number; y0: number; x1: number; y1: number }

export function quadBounds(q: Pt[]): Box {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of q) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  return { x0, y0, x1, y1 };
}

/** Quad around the convex hull of all corners of several quads (used to merge panels). */
export function mergeQuads(quads: Pt[][]): Quad {
  const hull = convexHull(quads.flat());
  const q = reduceToQuad(hull);
  if (!q || q.length < 4) {
    const b = quadBounds(quads.flat());
    return rectQuad(b.x0, b.y0, b.x1, b.y1);
  }
  return normaliseQuad(q);
}

/** Is this quad an upright box? */
export function isRect(q: Pt[]): boolean {
  return q[0][1] === q[1][1] && q[1][0] === q[2][0] && q[2][1] === q[3][1] && q[3][0] === q[0][0];
}

export function insideQuad(q: Quad, x: number, y: number): boolean {
  let c = false;
  for (let i = 0, j = 3; i < 4; j = i++) {
    const a = q[i], b = q[j];
    if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}
