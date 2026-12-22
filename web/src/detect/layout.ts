/**
 * Decides how a panel is shown so its lettering can be read:
 *  - the panel alone, when its letters are big enough
 *  - the panel with its lettering enlarged in the free space below or beside it, over several stops if there is a lot
 *  - a panel that is narrow enough: zoomed in, top to bottom in steps
 * Of the last two the cheapest wins, counting extra taps, small letters and a shrunken panel.
 * Pure: page px and screen units in, rectangles out.
 */
import { orderPanels } from './order.ts';
import { quadBounds } from './geometry.ts';
import type { Quad, TextBlock } from './types.ts';

export interface Rect { x0: number; y0: number; x1: number; y1: number }

/** One stop of the reader. */
export interface Stop {
  /** Page area (normalised) to show and where on the screen it goes: scale and screen position of its middle. */
  view: Rect;
  scale: number;
  cx: number;
  cy: number;
  /** Enlarged lettering: page area (normalised) and its place on the screen. */
  text: { from: Rect; to: Rect }[];
  /** Screen area behind the enlarged lettering. */
  box: Rect | null;
}

export interface Screen {
  w: number;
  h: number;
  /** Height capitals should have, in screen units. 0 = never enlarge. */
  letter: number;
  /** Space between things. */
  gap: number;
}

/** Letters may stay this much under the wanted size before anything is done about it. */
const NEAR_ENOUGH = 0.85;
/** Panel sizes to try, against filling the screen, and letter sizes, against the wanted one. */
const PANEL_SIZES = [1, 0.95, 0.9, 0.85, 0.8, 0.75, 0.7, 0.65, 0.6];
const LETTER_SIZES = [1.4, 1.3, 1.2, 1.1, 1, 0.92, 0.85];

/** Gives every piece of lettering to one panel: the smallest one around its middle, otherwise the nearest. */
export function assignText(quads: Quad[], blocks: TextBlock[]): TextBlock[][] {
  const out: TextBlock[][] = quads.map(() => []);
  const boxes = quads.map(quadBounds);
  for (const t of blocks) {
    const x = (t.x0 + t.x1) / 2, y = (t.y0 + t.y1) / 2;
    let best = -1, cost = Infinity;
    boxes.forEach((b, i) => {
      const dx = Math.max(b.x0 - x, 0, x - b.x1), dy = Math.max(b.y0 - y, 0, y - b.y1);
      const c = dx + dy > 0 ? 10 + dx + dy : inQuad(quads[i], x, y) ? (b.x1 - b.x0) * (b.y1 - b.y0) : 5;
      if (c < cost) { cost = c; best = i; }
    });
    if (best >= 0) out[best].push(t);
  }
  return out;
}

function inQuad(q: Quad, x: number, y: number): boolean {
  return q.every((a, i) => { const b = q[(i + 1) % 4]; return (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) >= -1e-9; });
}

/** Page areas to enlarge, in reading order: the lettering with some balloon around it, without cutting into its neighbours. */
function crops(blocks: TextBlock[], W: number, H: number, rtl: boolean): { r: Rect; letter: number }[] {
  // Blocks whose boxes overlap can't be cut apart.
  let rs = blocks.map((b) => ({ x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, letter: b.letter }));
  for (let again = true; again;) {
    again = false;
    for (let i = 0; i < rs.length && !again; i++) for (let j = 0; j < i && !again; j++) {
      const a = rs[i], b = rs[j];
      if (a.x0 >= b.x1 || b.x0 >= a.x1 || a.y0 >= b.y1 || b.y0 >= a.y1) continue;
      rs[j] = { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1), letter: Math.min(a.letter, b.letter) };
      rs.splice(i, 1);
      again = true;
    }
  }
  return readingOrder(rs, H / W, rtl).map((r) => {
    const px = (1.3 * r.letter * H) / W, py = 0.8 * r.letter;
    let l = px, t = py, rr = px, d = py;
    for (const o of rs) {
      if (o === r) continue;
      const besides = o.y0 < r.y1 + py && o.y1 > r.y0 - py, over = o.x0 < r.x1 + px && o.x1 > r.x0 - px;
      if (besides && o.x1 <= r.x0) l = Math.min(l, (r.x0 - o.x1) / 2);
      if (besides && o.x0 >= r.x1) rr = Math.min(rr, (o.x0 - r.x1) / 2);
      if (over && o.y1 <= r.y0) t = Math.min(t, (r.y0 - o.y1) / 2);
      if (over && o.y0 >= r.y1) d = Math.min(d, (o.y0 - r.y1) / 2);
    }
    return { r: { x0: Math.max(0, r.x0 - l), y0: Math.max(0, r.y0 - t), x1: Math.min(1, r.x1 + rr), y1: Math.min(1, r.y1 + d) }, letter: r.letter };
  });
}

function sortRects<T extends Rect>(rs: T[], rtl: boolean): T[] {
  const quads = rs.map((r): Quad => [[r.x0, r.y0], [r.x1, r.y0], [r.x1, r.y1], [r.x0, r.y1]]);
  return orderPanels(quads, rtl).map((q) => rs[quads.indexOf(q)]);
}

/** Balloons that (nearly) touch are read together, one group after the other. `ratio` = page height / width. */
function readingOrder<T extends Rect & { letter: number }>(rs: T[], ratio: number, rtl: boolean): T[] {
  const groups: T[][] = [];
  for (const r of rs) {
    const near = groups.filter((g) => g.some((o) => {
      const reach = 2.4 * Math.min(r.letter, o.letter);
      return Math.max(r.x0, o.x0) - Math.min(r.x1, o.x1) < reach * ratio && Math.max(r.y0, o.y0) - Math.min(r.y1, o.y1) < reach;
    }));
    groups.push([...near.flat(), r]);
    for (const g of near) groups.splice(groups.indexOf(g), 1);
  }
  const boxes = groups.map((g) => ({
    x0: Math.min(...g.map((r) => r.x0)), y0: Math.min(...g.map((r) => r.y0)), x1: Math.max(...g.map((r) => r.x1)), y1: Math.max(...g.map((r) => r.y1)), g,
  }));
  return sortRects(boxes, rtl).flatMap((b) => sortRects(b.g, rtl));
}

interface Item { from: Rect; w: number; h: number }
interface Page { rows: Item[][]; h: number }

/** Flows items into rows of width w and pages of height h. Null if one of them is too big. */
function flow(items: Item[], w: number, h: number, gap: number): Page[] | null {
  const pages: Page[] = [];
  let page: Page | null = null, row: Item[] = [], rowW = 0, rowH = 0;
  const close = () => {
    if (row.length === 0) return;
    if (!page || page.h + gap + rowH > h) { page = { rows: [], h: -gap }; pages.push(page); }
    page.rows.push(row);
    page.h += gap + rowH;
    row = []; rowW = 0; rowH = 0;
  };
  for (const it of items) {
    if (it.w > w + 0.5 || it.h > h + 0.5) return null;
    if (row.length > 0 && rowW + gap + it.w > w) close();
    rowW += (row.length > 0 ? gap : 0) + it.w;
    rowH = Math.max(rowH, it.h);
    row.push(it);
  }
  close();
  return pages;
}

export function layoutPanel(panel: Rect, blocks: TextBlock[], W: number, H: number, screen: Screen, rtl: boolean): Stop[] {
  const { w: vw, h: vh, letter, gap } = screen;
  const pw = Math.max(1e-6, (panel.x1 - panel.x0) * W), ph = Math.max(1e-6, (panel.y1 - panel.y0) * H);
  const fit = Math.min(vw / pw, vh / ph);
  const plain: Stop[] = [{ view: panel, scale: fit, cx: vw / 2, cy: vh / 2, text: [], box: null }];
  // Lettering that sticks out of the panel counts as unreadable too: it needs the box to be seen whole.
  const small = blocks.filter((b) => {
    const e = 0.5 * b.letter, ex = (e * H) / W;
    return b.letter * H * fit < NEAR_ENOUGH * letter || b.x0 < panel.x0 - ex || b.x1 > panel.x1 + ex || b.y0 < panel.y0 - e || b.y1 > panel.y1 + e;
  });
  if (letter <= 0 || small.length === 0) return plain;

  const cs = crops(blocks, W, H, rtl);
  // One scale for all: the usual letter gets the wanted size. Very wide pieces shrink to fit.
  const sizes = cs.map((c) => c.letter).sort((a, b) => a - b);
  const usual = sizes[sizes.length >> 1] * H;
  const items = (z: number, maxW: number, maxH: number): Item[] => cs.map(({ r }) => {
    const w = (r.x1 - r.x0) * W, h = (r.y1 - r.y0) * H, s = Math.min(z, maxW / w, maxH / h);
    return { from: r, w: w * s, h: h * s };
  });

  interface Plan { pages: Page[]; below: boolean; s: number; cost: number }
  /** Panel at k times full size with the lettering below or beside it, at z times the wanted size. */
  const plan = (k: number, z: number, below: boolean): Plan | null => {
    const s = fit * k;
    const aw = below ? vw - 2 * gap : vw - pw * s - 2 * gap, ah = below ? vh - ph * s - 2 * gap : vh - 2 * gap;
    if (aw <= 0 || ah <= 0) return null;
    const its = items((z * letter) / usual, aw, ah), pages = flow(its, aw, ah, gap);
    if (!pages) return null;
    // How much smaller than wanted the worst piece is; a piece as wide as the screen can't do better.
    const q = Math.min(...its.map((it, i) => {
      const cw = (cs[i].r.x1 - cs[i].r.x0) * W;
      return it.w / cw / Math.min(letter / usual, (vw - 2 * gap) / cw);
    }));
    return { pages, below, s, cost: pages.length - 1 + 2.5 * Math.max(0, 0.95 - q) + 0.9 * (1 - k) - 0.2 * (Math.min(q, z) - 1) };
  };
  const stops = ({ s, ...l }: Plan): Stop[] => {
    const tallest = Math.max(...l.pages.map((p) => p.h));
    const top = l.below ? Math.max(0, (vh - ph * s - tallest - 2 * gap) / 2) : 0;
    const left = l.below ? (vw - pw * s) / 2 : 0;
    const box: Rect = l.below ? { x0: 0, y0: top + ph * s, x1: vw, y1: vh } : { x0: pw * s, y0: 0, x1: vw, y1: vh };
    return l.pages.map((p) => {
      const text: Stop['text'] = [];
      let y = l.below ? box.y0 + gap : (vh - p.h) / 2;
      for (const row of p.rows) {
        const rw = row.reduce((n, it) => n + it.w, 0) + gap * (row.length - 1), rh = Math.max(...row.map((it) => it.h));
        let x = (box.x0 + box.x1 - rw) / 2;
        for (const it of rtl ? [...row].reverse() : row) {
          const y0 = y + (rh - it.h) / 2;
          text.push({ from: it.from, to: { x0: x, y0, x1: x + it.w, y1: y0 + it.h } });
          x += it.w + gap;
        }
        y += rh + gap;
      }
      return { view: panel, scale: s, cx: left + (pw * s) / 2, cy: l.below ? top + (ph * s) / 2 : vh / 2, text, box };
    });
  };

  let best: Plan | null = null;
  for (const k of PANEL_SIZES) for (const z of LETTER_SIZES) for (const below of [true, false]) {
    const l = plan(k, z, below);
    if (l && (!best || l.cost < best.cost - 1e-9)) best = l;
  }

  // Zoomed in, the panel is still no wider than the screen: read it downwards.
  const across = Math.min(letter / usual, vw / pw);
  if (across * usual >= NEAR_ENOUGH * letter && ph * across > vh) {
    // Each step starts early enough to show the first piece of lettering the last one cut off.
    const span = vh / across / H, out: Stop[] = [];
    for (let y0 = panel.y0; ;) {
      const y1 = y0 + span;
      out.push({ view: { x0: panel.x0, y0, x1: panel.x1, y1 }, scale: across, cx: vw / 2, cy: vh / 2, text: [], box: null });
      if (y1 >= panel.y1 - 1e-6) break;
      const cut = cs.filter(({ r }) => r.y1 > y1 && r.y0 > y0 + 0.1 * span).map(({ r }) => r.y0);
      y0 = Math.min(panel.y1 - span, y0 + 0.85 * span, ...cut);
    }
    if (!best || out.length - 0.8 < best.cost) return out;
  }
  return best ? stops(best) : plain;
}
