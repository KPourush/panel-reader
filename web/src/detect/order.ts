import { quadBounds, type Box } from './geometry.ts';
import { DEFAULT_PARAMS, type Quad } from './types.ts';

interface Item extends Box { i: number }

/**
 * Reading order by recursive XY-cut on the panel bounding boxes.
 * Rows first (widest horizontal gap), then columns within a row.
 * Boxes are shrunk by `slack` of their size first so slanted gutters still count as gaps.
 */
export function orderPanels(quads: Quad[], rtl: boolean, slack = DEFAULT_PARAMS.orderSlack): Quad[] {
  const items: Item[] = quads.map((q, i) => ({ i, ...quadBounds(q) }));
  const out: number[] = [];
  cut(items, rtl, slack, out);
  return out.map((i) => quads[i]);
}

function cut(items: Item[], rtl: boolean, slack: number, out: number[]): void {
  if (items.length === 0) return;
  if (items.length === 1) {
    out.push(items[0].i);
    return;
  }
  const h = findGap(items, false, slack);
  if (h !== null) {
    const [a, b] = partition(items, false, slack, h);
    cut(a, rtl, slack, out);
    cut(b, rtl, slack, out);
    return;
  }
  const v = findGap(items, true, slack);
  if (v !== null) {
    const [a, b] = partition(items, true, slack, v);
    if (rtl) {
      cut(b, rtl, slack, out);
      cut(a, rtl, slack, out);
    } else {
      cut(a, rtl, slack, out);
      cut(b, rtl, slack, out);
    }
    return;
  }
  // An inset overlaps the panel it sits on: read the panel underneath first.
  const base = items.find((a) => items.some((b) => b !== a && area(b) < area(a) && overlap(a, b) >= 0.8 * area(b)) && items.every((b) => area(b) <= area(a)));
  if (base) {
    out.push(base.i);
    cut(items.filter((it) => it !== base), rtl, slack, out);
    return;
  }
  // No clean cut: top-to-bottom by centre, then by x.
  const sorted = items.slice().sort((p, q) => {
    const dy = (p.y0 + p.y1) / 2 - (q.y0 + q.y1) / 2;
    if (Math.abs(dy) > 1e-9) return dy;
    const dx = (p.x0 + p.x1) / 2 - (q.x0 + q.x1) / 2;
    return rtl ? -dx : dx;
  });
  for (const s of sorted) out.push(s.i);
}

function area(b: Box): number {
  return (b.x1 - b.x0) * (b.y1 - b.y0);
}

function overlap(a: Box, b: Box): number {
  return Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
}

function shrunk(it: Item, vertical: boolean, slack: number): [number, number] {
  const a = vertical ? it.x0 : it.y0;
  const b = vertical ? it.x1 : it.y1;
  const s = (b - a) * slack;
  return [a + s, b - s];
}

/** Position of the widest gap along y (vertical=false) or x (vertical=true), or null. */
function findGap(items: Item[], vertical: boolean, slack: number): number | null {
  const iv = items.map((it) => shrunk(it, vertical, slack)).sort((p, q) => (p[0] - q[0]) || (p[1] - q[1]));
  let end = iv[0][1];
  let bestW = 0;
  let bestPos: number | null = null;
  for (let k = 1; k < iv.length; k++) {
    const [s, e] = iv[k];
    if (s > end) {
      const w = s - end;
      if (w > bestW) {
        bestW = w;
        bestPos = (s + end) / 2;
      }
    }
    if (e > end) end = e;
  }
  return bestPos;
}

function partition(items: Item[], vertical: boolean, slack: number, pos: number): [Item[], Item[]] {
  const a: Item[] = [];
  const b: Item[] = [];
  for (const it of items) {
    const [s, e] = shrunk(it, vertical, slack);
    if ((s + e) / 2 < pos) a.push(it);
    else b.push(it);
  }
  return [a, b];
}
