/**
 * Clears up stops that show nothing new, using what the detector alone can't know: where the lettering is.
 *  - joinQuiet: an end of a panel with nothing in it that was cut off goes back to its panel; empty paper is no panel
 *  - dropRepeats: false insets, doubles and halves of a panel that is shown anyway go; a panel shrinks to the part
 *    its insets leave free
 * Pure; same as android detect/Tidy.kt.
 */
import { insideQuad, isRect, signedArea, quadBounds, rectQuad, type Box } from './geometry.ts';
import { assignText } from './layout.ts';
import type { GreyPage } from './text.ts';
import type { Quad, TextBlock } from './types.ts';

/** Share of pixels with some drawing on them, up to which a part counts as quiet, and from which it is just a pattern of dots. */
const QUIET = 0.06, DOTS = 0.6;
/** Share of a panel that must be one tone to be empty paper. */
const PLAIN = 0.97;
/** Overlap (share of the smaller panel) from which a panel lies in another, and from which it mostly repeats it (more for tilted ones: their boxes always overlap). */
const INSIDE = 0.8, REPEATS = 0.3, REPEATS_TILTED = 0.5;
/** A panel inside another one this much smaller at most is the same panel. */
const DOUBLE = 0.7;
/** Share of each side that must be border: for an inset without lettering, for the dividing line of a half, and for all but one side of any inset. */
const FRAMED = 0.8, DIVIDED = 0.6, HINTED = 0.45;
/** A row or column of a panel with less than this share free belongs to its insets; a panel with less than that free in all is not shown. */
const FREE = 0.25;
/** A quiet piece without borders is only shown from this share of the page. */
const SCRAP = 0.06;
/** Narrowest leftover worth showing without lettering, and the share of the page two panels may cover when joined. */
const SLIVER = 0.09, WHOLE = 0.8;
const N = 40;

const size = (b: Box) => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);
const shared = (a: Box, b: Box) => size({ x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) });
const around = (a: Box, b: Box): Box => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) });
const toQuad = (b: Box): Quad => rectQuad(b.x0, b.y0, b.x1, b.y1);

interface Look { detail: number; tone: number; plain: number }

/** How much is drawn inside a box, its most common tone and the share of it that has that tone. */
function look({ g, w, h }: GreyPage, b: Box): Look {
  const m = 6, hist = new Int32Array(256);
  const x0 = Math.round(b.x0 * w) + m, x1 = Math.round(b.x1 * w) - m, y0 = Math.round(b.y0 * h) + m, y1 = Math.round(b.y1 * h) - m;
  let n = 0, drawn = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = y * w + x;
    n++;
    hist[g[i]]++;
    if (Math.abs(g[i + 1] - g[i - 1]) + Math.abs(g[i + w] - g[i - w]) > 40) drawn++;
  }
  if (n === 0) return { detail: 0, tone: 255, plain: 1 };
  let tone = 0, c = 0;
  for (let v = 1; v < 256; v++) if (hist[v] > hist[tone]) tone = v;
  for (let v = Math.max(0, tone - 12); v <= Math.min(255, tone + 12); v++) c += hist[v];
  return { detail: drawn / n, tone, plain: c / n };
}

const blank = (l: Look) => l.plain >= PLAIN && (l.tone <= 40 || l.tone >= 215);

/** Is there a gutter or a border line along this upright cut that stands out from the quiet side? A balloon may cover some of it. */
function divided({ g, w, h }: GreyPage, x: number, y0: number, y1: number, tone: number): boolean {
  const a = Math.round(y0 * h) + 4, b = Math.round(y1 * h) - 4, mid = Math.round(x * w), reach = Math.round(0.012 * w);
  for (let k = Math.max(0, mid - reach); k <= Math.min(w - 1, mid + reach); k++) {
    const hist = new Int32Array(256);
    let line = 0, c = 0, thin = 0;
    for (let y = a; y < b; y++) {
      const i = y * w + k, v = g[i];
      hist[v]++;
      // Clearly darker, or clearly brighter, than both sides.
      if (k < 4 || k >= w - 4) continue;
      const l = v - g[i - 4], r = v - g[i + 4];
      if (Math.min(l, r) > 40 || Math.max(l, r) < -40) thin++;
    }
    if (thin >= 0.8 * Math.max(1, b - a)) return true;
    for (let v = 1; v < 256; v++) if (hist[v] > hist[line]) line = v;
    if (line > 40 && line < 215) continue;
    for (let v = Math.max(0, line - 16); v <= Math.min(255, line + 16); v++) c += hist[v];
    if (c / Math.max(1, b - a) >= 0.8 && Math.abs(line - tone) > 24) return true;
  }
  return false;
}

export function joinQuiet(page: GreyPage, quads: Quad[], text: TextBlock[]): Quad[] {
  const out = quads.slice();
  const near = (a: number, b: number, d: number) => Math.abs(a - b) <= d;
  for (let i = 0; i < out.length; i++) {
    if (out.length === 1) break;
    if (!isRect(out[i]) || assignText(out, text)[i].length > 0) continue;
    const a = quadBounds(out[i]), l = look(page, a);
    if (l.detail > QUIET) continue;
    if (blank(l)) {
      out.splice(i, 1);
      i = -1; // the panels changed: look again
      continue;
    }
    // Only sideways: pieces on top of each other are usually panels of their own.
    const best = out.findIndex((q, j) => {
      if (j === i || !isRect(q)) return false;
      const b = quadBounds(q);
      return near(a.y0, b.y0, 0.02) && near(a.y1, b.y1, 0.02) && (near(a.x1, b.x0, 0.004) || near(b.x1, a.x0, 0.004)) && !divided(page, Math.max(a.x0, b.x0), a.y0, a.y1, l.tone);
    });
    if (best < 0) continue;
    out[best] = toQuad(around(a, quadBounds(out[best])));
    out.splice(i, 1);
    i = -1;
  }
  return out;
}

/** Share of each side of a box that is border, weakest first. The page edge counts as border. */
function borders({ g, w, h }: GreyPage, b: Box): number[] {
  const x0 = Math.round(b.x0 * w), x1 = Math.min(w - 1, Math.round(b.x1 * w)), y0 = Math.round(b.y0 * h), y1 = Math.min(h - 1, Math.round(b.y1 * h));
  const side = (vertical: boolean, pos: number, from: number, to: number) => {
    const across = vertical ? w : h, step = vertical ? 1 : w;
    if (pos < 5 || pos > across - 6) return 1;
    let best = 0;
    for (let k = pos - 4; k <= pos + 4; k++) {
      let n = 0;
      for (let t = from; t <= to; t++) { const i = vertical ? t * w + k : k * w + t; if (Math.abs(g[i + step] - g[i - step]) >= 24) n++; }
      best = Math.max(best, n / (to - from + 1));
    }
    return best;
  };
  return [side(true, x0, y0, y1), side(true, x1, y0, y1), side(false, y0, x0, x1), side(false, y1, x0, x1)].sort((p, q) => p - q);
}

/** What is left of panel i outside its insets and with its own lettering; null if that is next to nothing. */
function freePart(quads: Quad[], i: number, own: TextBlock[]): Quad | null {
  const b = quadBounds(quads[i]), area = signedArea(quads[i]);
  const over = quads.filter((q, j) => j !== i && signedArea(q) < area && shared(b, quadBounds(q)) > 0);
  if (over.length === 0) return quads[i];
  const X = (k: number) => b.x0 + ((b.x1 - b.x0) * k) / N, Y = (k: number) => b.y0 + ((b.y1 - b.y0) * k) / N;
  const free = new Uint8Array(N * N);
  let all = 0;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (!over.some((q) => insideQuad(q, X(x + 0.5), Y(y + 0.5)))) { free[y * N + x] = 1; all++; }
  if (own.length === 0 && all < FREE * N * N) return null;
  let x0 = 0, y0 = 0, x1 = N, y1 = N;
  const row = (y: number) => { let n = 0; for (let x = x0; x < x1; x++) n += free[y * N + x]; return n < FREE * (x1 - x0); };
  const col = (x: number) => { let n = 0; for (let y = y0; y < y1; y++) n += free[y * N + x]; return n < FREE * (y1 - y0); };
  for (let again = true; again;) {
    again = false;
    if (y1 - y0 > 1 && row(y0)) { y0++; again = true; }
    if (y1 - y0 > 1 && row(y1 - 1)) { y1--; again = true; }
    if (x1 - x0 > 1 && col(x0)) { x0++; again = true; }
    if (x1 - x0 > 1 && col(x1 - 1)) { x1--; again = true; }
  }
  let r: Box = { x0: X(x0), y0: Y(y0), x1: X(x1), y1: Y(y1) };
  for (const t of own) r = around(r, t);
  r = { x0: Math.max(b.x0, r.x0), y0: Math.max(b.y0, r.y0), x1: Math.min(b.x1, r.x1), y1: Math.min(b.y1, r.y1) };
  if (size(r) >= 0.9 * size(b)) return quads[i];
  return own.length === 0 && Math.min(r.x1 - r.x0, r.y1 - r.y0) < SLIVER ? null : toQuad(r);
}

/** One change for the better, or null. */
function step(page: GreyPage, quads: Quad[], text: TextBlock[]): Quad[] | null {
  const own = assignText(quads, text), boxes = quads.map(quadBounds);
  const without = (i: number) => quads.filter((_, k) => k !== i);
  for (let i = 0; i < quads.length && quads.length > 1; i++) {
    const a = boxes[i];
    if (own[i].length === 0 && isRect(quads[i])) {
      const l = look(page, a);
      if (blank(l) || (l.detail <= QUIET && size(a) < SCRAP && borders(page, a)[1] < HINTED)) return without(i);
    }
    let p = -1, over = 0;
    boxes.forEach((b, j) => {
      if (j === i || size(b) < size(a) || (size(b) === size(a) && j > i)) return;
      const o = shared(a, b) / size(a);
      if (o > over) { over = o; p = j; }
    });
    if (over < REPEATS) continue;
    const b = boxes[p], silent = own[i].length === 0, straight = isRect(quads[i]);
    const [weakest, second] = straight ? borders(page, a) : [0, 1];
    // Boxes of tilted panels overlap although the panels don't: never drop one of those, only join them.
    const level = straight && isRect(quads[p]);
    if (over >= INSIDE && level) {
      if (size(a) >= DOUBLE * size(b)) return without(own[p].length === 0 && weakest >= FRAMED ? p : i);
      const sides = [a.x0 - b.x0, a.y0 - b.y0, b.x1 - a.x1, b.y1 - a.y1].filter((d) => d <= 0.02).length;
      if (weakest < (silent ? FRAMED : sides >= 3 ? DIVIDED : 0) || second < HINTED || (silent && look(page, a).detail > DOTS)) return without(i);
    } else if (silent && weakest < FRAMED && (level || over >= REPEATS_TILTED)) {
      // Half a panel again, half something new: show both as one, unless that swallows other panels or ends up as the full page.
      const u = around(a, b);
      const swallows = boxes.some((c, k) => k !== i && k !== p && shared(c, u) - Math.max(shared(c, a), shared(c, b)) > 0.3 * size(c));
      if (!swallows && (size(u) < WHOLE || size(u) < 1.15 * size(b))) return quads.map((q, k) => (k === p ? toQuad(u) : q)).filter((_, k) => k !== i);
    }
  }
  return null;
}

export function dropRepeats(page: GreyPage, quads: Quad[], text: TextBlock[]): Quad[] {
  const settle = (qs: Quad[]) => {
    for (let next: Quad[] | null = qs; next; next = step(page, qs, text)) qs = next;
    return qs;
  };
  let out = settle(quads);
  for (let i = 0; i < out.length; i++) {
    if (!isRect(out[i])) continue;
    const part = freePart(out, i, assignText(out, text)[i]);
    out = part ? out.map((q, k) => (k === i ? part : q)) : out.filter((_, k) => k !== i);
    if (!part) i--;
  }
  return settle(out);
}
