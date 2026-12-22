/**
 * Finds the lettering on a page (balloons, captions), so the reader can zoom until it is readable.
 * No recognition, only where text is and how tall its letters are:
 *  1. ink = pixels clearly darker (or, in a second pass, brighter) than their surroundings
 *  2. connected pieces of ink the size of letters
 *  3. pieces of one height side by side form lines, lines close together form blocks
 *  4. each line gets a score for how much it looks like lettering (even ground, strong contrast, level letters);
 *     a block needs one sure line, the others may be weaker
 */
import { isRect, quadBounds, rectQuad } from './geometry.ts';
import { DEFAULT_TEXT_PARAMS, type Quad, type TextBlock, type TextParams } from './types.ts';

/** Grey page, w x h. */
export interface GreyPage { g: Uint8Array; w: number; h: number }

interface Glyph { x0: number; y0: number; x1: number; y1: number; n: number; used: boolean }
interface Line { x0: number; y0: number; x1: number; y1: number; h: number; letters: number; glyphs: Glyph[]; dark: boolean; score: number }
/** Like TextBlock, in px. */
interface Block extends TextBlock { dark: boolean }

export function findText(page: GreyPage, params: Partial<TextParams> = {}): TextBlock[] {
  const p = { ...DEFAULT_TEXT_PARAMS, ...params };
  const { g, w, h } = page;
  const mean = localMean(g, w, h, Math.max(4, Math.round(p.meanRadius * h)));
  const lines: Line[] = [], loose: Line[] = [];
  const all = [true, false].map((dark) => glyphs(g, mean, w, h, dark, p));
  all.forEach((gl, k) => findLines(gl, g, w, h, k === 0, p, lines, loose));
  const found = blocks(lines, p);
  // Balloons with a word or two ("NO.", "OH!") are too short to judge alone: they must have the page's usual
  // letter size and stand on plain white or black.
  const sizes = found.map((b) => b.letter).sort((a, b) => a - b);
  const usual = sizes.length > 0 ? sizes[sizes.length >> 1] : p.usualLetter * h;
  const inside = (l: Line) => found.some((b) => l.x0 < b.x1 && l.x1 >= b.x0 && l.y0 < b.y1 && l.y1 >= b.y0);
  const short = loose.filter((l) => l.h <= p.shortSize * usual && usual <= p.shortSize * l.h && !inside(l) && onPlain(g, w, h, l, p));
  found.push(...blocks(short, { ...p, sureLine: -Infinity, minBlockLetters: p.minShortLetters }));
  for (const b of found) for (let k = 0; k < 3; k++) grow(b, all[b.dark ? 0 : 1], p);
  return found.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0).map((b) => ({ x0: b.x0 / w, y0: b.y0 / h, x1: b.x1 / w, y1: b.y1 / h, letter: b.letter / h }));
}

/** Mean of the (2r+1)^2 window around each pixel, by sliding sums. */
function localMean(g: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const out = new Uint8Array(w * h);
  const col = new Int32Array(w);
  let rows = 0;
  for (let y = 0; y <= Math.min(r - 1, h - 1); y++) { rows++; for (let x = 0; x < w; x++) col[x] += g[y * w + x]; }
  for (let y = 0; y < h; y++) {
    if (y + r < h) { rows++; for (let x = 0, i = (y + r) * w; x < w; x++, i++) col[x] += g[i]; }
    if (y - r - 1 >= 0) { rows--; for (let x = 0, i = (y - r - 1) * w; x < w; x++, i++) col[x] -= g[i]; }
    let sum = 0, cols = 0;
    for (let x = 0; x < Math.min(r, w); x++) { sum += col[x]; cols++; }
    for (let x = 0; x < w; x++) {
      if (x + r < w) { sum += col[x + r]; cols++; }
      if (x - r - 1 >= 0) { sum -= col[x - r - 1]; cols--; }
      out[y * w + x] = Math.floor(sum / (cols * rows));
    }
  }
  return out;
}

/** Connected pieces (8 neighbours) of ink that are about the size of letters. */
function glyphs(g: Uint8Array, mean: Uint8Array, w: number, h: number, dark: boolean, p: TextParams): Glyph[] {
  const ink = new Uint8Array(w * h);
  for (let i = 0; i < ink.length; i++) ink[i] = (dark ? mean[i] - g[i] : g[i] - mean[i]) >= p.inkContrast ? 1 : 0;
  const minH = p.minLetter * h, maxH = p.maxLetter * h;
  const out: Glyph[] = [];
  const stack = new Int32Array(w * h);
  for (let s = 0; s < ink.length; s++) {
    if (ink[s] !== 1) continue;
    let top = 0, n = 0, x0 = w, x1 = 0, y0 = h, y1 = 0;
    stack[top++] = s;
    ink[s] = 2;
    while (top > 0) {
      const i = stack[--top], y = (i / w) | 0, x = i - y * w;
      n++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      for (let yy = Math.max(0, y - 1); yy <= Math.min(h - 1, y + 1); yy++) {
        for (let xx = Math.max(0, x - 1); xx <= Math.min(w - 1, x + 1); xx++) {
          const j = yy * w + xx;
          if (ink[j] === 1) { ink[j] = 2; stack[top++] = j; }
        }
      }
    }
    const gh = y1 - y0 + 1, gw = x1 - x0 + 1;
    // Letters of a word may touch, so a piece can be several letters wide.
    if (gh < minH || gh > maxH || gw > p.maxWide * gh || n < p.minInk * gw * gh || n > p.maxInk * gw * gh && gw > 0.5 * gh) continue;
    out.push({ x0, y0, x1, y1, n, used: false });
  }
  return out;
}

function findLines(gl: Glyph[], g: Uint8Array, w: number, h: number, dark: boolean, p: TextParams, lines: Line[], loose: Line[]): void {
  gl.sort((a, b) => a.x0 - b.x0 || a.y0 - b.y0);
  for (let i = 0; i < gl.length; i++) {
    if (gl[i].used) continue;
    const run = [gl[i]];
    gl[i].used = true;
    let last = gl[i];
    for (let j = i + 1; j < gl.length; j++) {
      const c = gl[j], lh = last.y1 - last.y0 + 1, ch = c.y1 - c.y0 + 1;
      if (c.x0 - last.x1 > p.wordGap * Math.max(lh, ch)) { if (c.x0 - last.x1 > p.wordGap * p.maxLetter * h) break; continue; }
      if (c.used || ch > p.sameHeight * lh || lh > p.sameHeight * ch) continue;
      // Same line: middles close together (lettering may slope a little).
      if (Math.abs(c.y0 + c.y1 - last.y0 - last.y1) > p.lineDrift * (lh + ch)) continue;
      run.push(c);
      c.used = true;
      last = c;
    }
    let letters = 0;
    const hs: number[] = [];
    let x0 = w, x1 = 0, y0 = h, y1 = 0;
    for (const c of run) {
      const ch = c.y1 - c.y0 + 1;
      letters += Math.max(1, Math.round((c.x1 - c.x0 + 1) / (0.85 * ch)));
      hs.push(ch);
      x0 = Math.min(x0, c.x0); x1 = Math.max(x1, c.x1); y0 = Math.min(y0, c.y0); y1 = Math.max(y1, c.y1);
    }
    if (letters < p.minLineLetters) continue;
    hs.sort((a, b) => a - b);
    const line = { x0, y0, x1, y1, h: hs[hs.length >> 1], letters, glyphs: run, dark, score: 0 };
    line.score = WEIGHTS[0];
    features(g, w, h, line).forEach((f, k) => { line.score += WEIGHTS[k + 1] * f; });
    if (line.score >= p.weakLine) lines.push(line);
    if (letters <= p.maxShortLetters && line.score >= p.shortLine) loose.push(line);
  }
}

/** Is there nothing but plain white or black for a letter's height all around the line? */
function onPlain(g: Uint8Array, w: number, h: number, l: Line, p: TextParams): boolean {
  const pad = Math.max(2, Math.round(p.shortPad * l.h));
  let n = 0, plain = 0;
  for (let y = l.y0 - pad; y <= l.y1 + pad; y++) {
    for (let x = l.x0 - pad; x <= l.x1 + pad; x++) {
      if (y >= l.y0 - 1 && y <= l.y1 + 1 && x >= l.x0 - 1 && x <= l.x1 + 1) continue;
      n++;
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      const v = g[y * w + x];
      if (l.dark ? v >= p.shortTone : v <= 255 - p.shortTone) plain++;
    }
  }
  if (plain < p.shortPlain * n) return false;
  // Eyes and splinters are solid shapes; a word crosses most rows with at least three strokes.
  let rows = 0;
  for (let y = l.y0; y <= l.y1; y++) {
    let strokes = 0, on = false;
    for (let x = l.x0; x <= l.x1; x++) {
      const v = g[y * w + x], ink = l.dark ? v < 128 : v >= 128;
      if (ink && !on) strokes++;
      on = ink;
    }
    if (strokes >= 3) rows++;
  }
  if (rows < p.shortStrokes * (l.y1 - l.y0 + 1)) return false;
  // Every piece needs strokes in full black (or white), not just shading.
  return l.glyphs.every((c) => {
    let full = 0;
    for (let y = c.y0; y <= c.y1; y++) for (let x = c.x0; x <= c.x1; x++) { const v = g[y * w + x]; if (l.dark ? v <= p.shortInk : v >= 255 - p.shortInk) full++; }
    return full >= p.shortFull * c.n;
  });
}

/** Takes in single letters and short words just above, below or beside a block that its lines missed. */
function grow(b: Block, gl: Glyph[], p: TextParams): void {
  const lh = b.letter, dy = p.leading * lh, dx = p.wordGap * lh;
  let { x0, y0, x1, y1 } = b;
  for (const c of gl) {
    const ch = c.y1 - c.y0 + 1;
    if (ch < 0.7 * lh || ch > 1.35 * lh) continue;
    const besides = c.y0 >= b.y0 - 0.3 * lh && c.y1 < b.y1 + 0.3 * lh && c.x1 >= b.x0 - dx && c.x0 <= b.x1 + dx;
    const above = 2 * (Math.min(b.x1, c.x1 + 1) - Math.max(b.x0, c.x0)) >= Math.min(b.x1 - b.x0, c.x1 + 1 - c.x0) && c.y1 >= b.y0 - dy && c.y0 <= b.y1 + dy;
    if (!besides && !above) continue;
    x0 = Math.min(x0, c.x0); y0 = Math.min(y0, c.y0); x1 = Math.max(x1, c.x1 + 1); y1 = Math.max(y1, c.y1 + 1);
  }
  b.x0 = x0; b.y0 = y0; b.x1 = x1; b.y1 = y1;
}

/** What tells lettering from art, measured on one line. All values are roughly 0..1. */
function features(g: Uint8Array, w: number, h: number, l: Line): number[] {
  const hist = new Int32Array(256), ring = new Int32Array(256);
  const pad = Math.max(2, Math.round(0.35 * l.h));
  let n = 0, m = 0;
  for (let y = Math.max(0, l.y0 - pad); y <= Math.min(h - 1, l.y1 + pad); y++) {
    for (let x = Math.max(0, l.x0 - pad); x <= Math.min(w - 1, l.x1 + pad); x++) {
      if (y >= l.y0 && y <= l.y1 && x >= l.x0 && x <= l.x1) { hist[g[y * w + x]]++; n++; } else { ring[g[y * w + x]]++; m++; }
    }
  }
  // The ground is the most common tone on the bright side of dark letters, or the dark side of bright ones.
  let sum = 0;
  for (let v = 0; v < 256; v++) sum += v * hist[v];
  const avg = Math.floor(sum / n);
  let mode = avg, best = -1;
  for (let v = l.dark ? avg : 0; v <= (l.dark ? 255 : avg); v++) {
    let c = 0;
    for (let d = Math.max(0, v - 4); d <= Math.min(255, v + 4); d++) c += hist[d] + ring[d];
    if (c > best) { best = c; mode = v; }
  }
  const share = (a: Int32Array, lo: number, hi: number) => { let c = 0; for (let v = Math.max(0, lo); v <= Math.min(255, hi); v++) c += a[v]; return c; };
  const even = share(hist, mode - 12, mode + 12) / n, around = share(ring, mode - 12, mode + 12) / Math.max(1, m);
  // The letters' own tone: the far 12% of the line.
  let ink = l.dark ? 0 : 255, c = 0;
  while (ink >= 0 && ink < 256 && (c += hist[ink]) < 0.12 * n) ink += l.dark ? 1 : -1;
  const contrast = Math.abs(mode - ink) / 255;
  const solid = (l.dark ? share(hist, 0, ink + 40) : share(hist, ink - 40, 255)) / n;
  let tall = 0, top = 0, foot = 0, wide = 0;
  const mid = (a: number[]) => a.sort((x, y) => x - y)[a.length >> 1];
  // Height, top and foot of each piece against its neighbours'.
  for (let i = 0; i < l.glyphs.length; i++) {
    const a = l.glyphs[i], near = l.glyphs.slice(Math.max(0, i - 2), i + 3);
    tall += Math.min(1, Math.abs(a.y1 - a.y0 + 1 - l.h) / l.h);
    top += Math.min(1, Math.abs(a.y0 - mid(near.map((q) => q.y0))) / l.h);
    foot += Math.min(1, Math.abs(a.y1 - mid(near.map((q) => q.y1))) / l.h);
    wide += Math.min(1, (a.x1 - a.x0 + 1) / l.h / 4);
  }
  const k = l.glyphs.length;
  return [Math.min(1, l.letters / 20), Math.min(1, 1 / l.letters), even, around, contrast, solid, tall / k, top / k, foot / k, wide / k, l.dark ? 1 : 0, l.h / h / DEFAULT_TEXT_PARAMS.maxLetter, Math.abs(mode / 255 - 0.5) * 2];
}
/** Fitted on 225,000 lines from comics, labelled by a text recogniser: bias, then one weight per feature. */
const WEIGHTS = [-5.16, 0.57, -10.28, 1.54, 2.66, 7.16, 1.61, 0.90, -8.88, -10.21, -5.30, 1.15, 0.46, -0.55];

/** Joins lines that belong together. */
function blocks(lines: Line[], p: TextParams): Block[] {
  const root = lines.map((_, i) => i);
  const find = (i: number): number => { while (root[i] !== i) i = root[i] = root[root[i]]; return i; };
  for (let i = 0; i < lines.length; i++) {
    for (let j = 0; j < i; j++) {
      const a = lines[i], b = lines[j], lh = Math.max(a.h, b.h);
      if (a.dark !== b.dark) continue;
      if (a.h > p.blockHeights * b.h || b.h > p.blockHeights * a.h) continue;
      const gy = Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1), gx = Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1);
      if ((gy <= p.leading * lh && -gx >= p.overlap * Math.min(a.x1 - a.x0, b.x1 - b.x0)) || (gy < 0 && gx <= 1.5 * lh)) root[find(i)] = find(j);
    }
  }
  const groups = new Map<number, Line[]>();
  lines.forEach((l, i) => { const r = find(i); groups.set(r, [...(groups.get(r) ?? []), l]); });
  const out: Block[] = [];
  for (const ls of groups.values()) {
    const letters = ls.reduce((n, l) => n + l.letters, 0);
    if (letters < p.minBlockLetters || Math.max(...ls.map((l) => l.score)) < p.sureLine) continue;
    const hs = ls.flatMap((l) => l.glyphs.map((c) => c.y1 - c.y0 + 1)).sort((a, b) => a - b);
    out.push({
      x0: Math.min(...ls.map((l) => l.x0)), y0: Math.min(...ls.map((l) => l.y0)),
      x1: Math.max(...ls.map((l) => l.x1)) + 1, y1: Math.max(...ls.map((l) => l.y1)) + 1,
      letter: hs[hs.length >> 1], dark: ls[0].dark,
    });
  }
  return out;
}

/**
 * Takes the empty paper off the sides of straight panels (gutter left on by a cut, page margins of a splash):
 * rows and columns are dropped while they are one even white or black. A strip beyond a gutter goes too
 * when it belongs to other panels.
 */
export function trimPanels(page: GreyPage, quads: Quad[], params: Partial<TextParams> = {}): Quad[] {
  const p = { ...DEFAULT_TEXT_PARAMS, ...params };
  const { g, w, h } = page;
  const empty = (start: number, step: number, n: number) => {
    const hist = new Int32Array(256);
    for (let k = 0, i = start; k < n; k++, i += step) hist[g[i]]++;
    let mode = 0, c = 0;
    for (let v = 1; v < 256; v++) if (hist[v] > hist[mode]) mode = v;
    if (mode < p.paper && mode > 255 - p.paper) return false;
    for (let v = Math.max(0, mode - 12); v <= Math.min(255, mode + 12); v++) c += hist[v];
    return c >= p.emptyShare * n;
  };
  const boxes = quads.map(quadBounds);
  return quads.map((q, self) => {
    if (!isRect(q)) return q;
    const b = boxes[self];
    const X0 = Math.max(0, Math.round(b.x0 * w)), Y0 = Math.max(0, Math.round(b.y0 * h)), X1 = Math.min(w, Math.round(b.x1 * w)), Y1 = Math.min(h, Math.round(b.y1 * h));
    const whole = (X1 - X0) * (Y1 - Y0) >= 0.95 * w * h, most = whole ? p.maxTrimPage : p.maxTrim;
    const mx = Math.min(Math.floor(most * w), (X1 - X0) >> 2), my = Math.min(Math.floor(most * h), (Y1 - Y0) >> 2);
    /** Share of a strip of this panel (px) that lies in other, smaller or equal panels. */
    const taken = (l: number, t: number, r: number, d: number) => {
      let best = 0;
      boxes.forEach((o, i) => {
        if (i === self || (o.x1 - o.x0) * (o.y1 - o.y0) > 2 * (b.x1 - b.x0) * (b.y1 - b.y0)) return;
        const iw = Math.min(r, o.x1 * w) - Math.max(l, o.x0 * w), ih = Math.min(d, o.y1 * h) - Math.max(t, o.y0 * h);
        if (iw > 0 && ih > 0) best = Math.max(best, (iw * ih) / ((r - l) * (d - t)));
      });
      return best;
    };
    let x0 = X0, y0 = Y0, x1 = X1, y1 = Y1;
    const sx = Math.floor(p.maxStrip * (X1 - X0)), sy = Math.floor(p.maxStrip * (Y1 - Y0));
    for (let k = 1; k <= sx; k++) if (empty(Y0 * w + X0 + k, w, Y1 - Y0) && taken(X0, Y0, X0 + k, Y1) >= p.stripTaken) x0 = X0 + k;
    for (let k = 1; k <= sx; k++) if (empty(Y0 * w + X1 - 1 - k, w, Y1 - Y0) && taken(X1 - k, Y0, X1, Y1) >= p.stripTaken) x1 = X1 - k;
    for (let k = 1; k <= sy; k++) if (empty((Y0 + k) * w + x0, 1, x1 - x0) && taken(x0, Y0, x1, Y0 + k) >= p.stripTaken) y0 = Y0 + k;
    for (let k = 1; k <= sy; k++) if (empty((Y1 - 1 - k) * w + x0, 1, x1 - x0) && taken(x0, Y1 - k, x1, Y1) >= p.stripTaken) y1 = Y1 - k;
    const XA = x0, YA = y0, XB = x1, YB = y1;
    while (y0 - YA < my && empty(y0 * w + x0, 1, x1 - x0)) y0++;
    while (YB - y1 < my && empty((y1 - 1) * w + x0, 1, x1 - x0)) y1--;
    while (x0 - XA < mx && empty(y0 * w + x0, w, y1 - y0)) x0++;
    while (XB - x1 < mx && empty(y0 * w + x1 - 1, w, y1 - y0)) x1--;
    if (x0 === X0 && y0 === Y0 && x1 === X1 && y1 === Y1) return q;
    return rectQuad(x0 === X0 ? b.x0 : x0 / w, y0 === Y0 ? b.y0 : y0 / h, x1 === X1 ? b.x1 : x1 / w, y1 === Y1 ? b.y1 : y1 / h);
  });
}
