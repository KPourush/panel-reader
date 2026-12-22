import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { layoutPage, SCREENS, type LayoutCase } from '../../scripts/layouts.ts';
import { quadBounds } from './geometry.ts';
import { assignText, layoutPanel, type Rect, type Stop } from './layout.ts';
import { analysePage, textPage } from './page.ts';
import { tidyPage, type TidyCase } from '../../scripts/tidy.ts';
import { dropRepeats, joinQuiet } from './tidy.ts';
import { findText, trimPanels, type GreyPage } from './text.ts';
import type { Quad, TextBlock } from './types.ts';

const root = join(__dirname, '..', '..', '..', 'fixtures');
const load = (name: string) => {
  const fx = JSON.parse(readFileSync(join(root, 'expected', name), 'utf8'));
  const png = PNG.sync.read(readFileSync(join(root, fx.image)));
  return { fx, img: { width: png.width, height: png.height, data: png.data } };
};
const rect = (x0: number, y0: number, x1: number, y1: number): Quad => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

/** Same structure, numbers within 1e-9. */
function same(a: unknown, b: unknown, at = ''): void {
  if (typeof a === 'number' && typeof b === 'number') { if (Math.abs(a - b) > 1e-9) throw new Error(`${at}: ${a} instead of ${b}`); return; }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    expect(Object.keys(a), at).toEqual(Object.keys(b));
    for (const k of Object.keys(a)) same((a as never)[k], (b as never)[k], `${at}.${k}`);
    return;
  }
  expect(a, at).toBe(b);
}

describe('lettering on the fixtures', () => {
  for (const file of readdirSync(join(root, 'expected'))) {
    it(file.replace('.json', ''), () => {
      const { fx, img } = load(file);
      const info = analysePage(img, textPage(img));
      // Finds every balloon that has letters, and nothing in the art.
      const truth: number[][] = fx.truth.text ?? [];
      expect(info.text.length).toBe(truth.length);
      for (const [x0, y0, x1, y1] of truth) {
        expect(info.text.some((t) => Math.abs(t.x0 - x0) < 0.01 && Math.abs(t.y0 - y0) < 0.01 && Math.abs(t.x1 - x1) < 0.01 && Math.abs(t.y1 - y1) < 0.01), `text at ${x0}, ${y0}`).toBe(true);
      }
      same(info.quads, fx.golden.reader.quads, 'quads');
      same(info.text, fx.golden.reader.text, 'text');
      same(SCREENS.map((s) => layoutPage(info, img.width, img.height, s, fx.rtl)), fx.golden.reader.stops, 'stops');
    });
  }
});

describe('layout', () => {
  const cases: (LayoutCase & { stops: Stop[] })[] = JSON.parse(readFileSync(join(root, 'layouts.json'), 'utf8'));

  it('gives the expected stops', () => cases.forEach((c, i) => same(layoutPanel(c.panel, c.blocks, c.W, c.H, c.screen, c.rtl), c.stops, `case ${i}`)));

  it('covers every kind of layout', () => {
    const has = (f: (s: Stop[]) => boolean) => expect(cases.filter((c) => f(c.stops)).length).toBeGreaterThan(0);
    has((s) => s.length === 1 && !s[0].box);
    has((s) => s.length > 1 && !s[0].box);
    has((s) => s.length === 1 && !!s[0].box && s[0].box.x0 === 0);
    has((s) => s.length === 1 && !!s[0].box && s[0].box.x0 > 0);
    has((s) => s.length > 1 && !!s[0].box);
  });

  it('keeps the box on the screen, off the panel, and shows all lettering in it', () => {
    const within = (a: Rect, b: Rect) => a.x0 >= b.x0 - 1e-6 && a.y0 >= b.y0 - 1e-6 && a.x1 <= b.x1 + 1e-6 && a.y1 <= b.y1 + 1e-6;
    for (const c of cases) {
      for (const s of c.stops) {
        if (!s.box) { expect(s.text).toEqual([]); continue; }
        expect(within(s.box, { x0: 0, y0: 0, x1: c.screen.w, y1: c.screen.h })).toBe(true);
        const hw = ((c.panel.x1 - c.panel.x0) * c.W * s.scale) / 2, hh = ((c.panel.y1 - c.panel.y0) * c.H * s.scale) / 2;
        expect(s.box.y0 >= s.cy + hh - 1e-6 || s.box.x0 >= s.cx + hw - 1e-6).toBe(true);
        s.text.forEach((t, i) => {
          expect(within(t.to, s.box!)).toBe(true);
          // never distorted, never on top of each other
          expect((t.to.x1 - t.to.x0) / ((t.from.x1 - t.from.x0) * c.W)).toBeCloseTo((t.to.y1 - t.to.y0) / ((t.from.y1 - t.from.y0) * c.H), 6);
          for (const o of s.text.slice(0, i)) expect(o.to.x1 <= t.to.x0 + 1e-6 || t.to.x1 <= o.to.x0 + 1e-6 || o.to.y1 <= t.to.y0 + 1e-6).toBe(true);
        });
      }
      if (c.stops[0].box) for (const b of c.blocks) expect(c.stops.some((s) => s.text.some((t) => within(b, t.from)))).toBe(true);
    }
  });

  const screen = { w: 400, h: 800, letter: 10, gap: 8 };
  const block = (x0: number, y0: number, x1: number, y1: number): TextBlock => ({ x0, y0, x1, y1, letter: 0.008 });

  it('leaves a panel alone when it has no small lettering, or enlarging is off', () => {
    const panel = { x0: 0, y0: 0.1, x1: 1, y1: 0.4 };
    expect(layoutPanel(panel, [], 1000, 1500, screen, false)).toHaveLength(1);
    expect(layoutPanel(panel, [], 1000, 1500, screen, false)[0].box).toBeNull();
    expect(layoutPanel(panel, [block(0.1, 0.15, 0.3, 0.2)], 1000, 1500, { ...screen, letter: 0 }, false)[0].box).toBeNull();
    const [s] = layoutPanel(panel, [block(0.1, 0.15, 0.3, 0.2)], 1000, 1500, screen, false);
    expect(s.scale).toBeCloseTo(0.4, 6); // the panel still fills the width
    expect(s.text).toHaveLength(1);
  });

  it('puts the lettering in reading order', () => {
    const panel = { x0: 0, y0: 0.1, x1: 1, y1: 0.4 }, l = block(0.1, 0.15, 0.25, 0.2), r = block(0.7, 0.15, 0.85, 0.2);
    // Read first = above the other, or in the same row on the side the reading starts from.
    const firstIsLeft = (rtl: boolean) => {
      const [a, b] = layoutPanel(panel, [r, l], 1000, 1500, screen, rtl)[0].text;
      const a1 = a.to.y1 <= b.to.y0 || (b.to.y1 > a.to.y0 && (rtl ? a.to.x0 > b.to.x0 : a.to.x0 < b.to.x0));
      return (a1 ? a : b).from.x0 < 0.5;
    };
    expect(firstIsLeft(false)).toBe(true);
    expect(firstIsLeft(true)).toBe(false);
  });

  it('gives lettering to the smallest panel around it, or the nearest', () => {
    const a = rect(0, 0, 1, 1), b = rect(0.5, 0.5, 0.9, 0.9);
    expect(assignText([a, b], [block(0.6, 0.6, 0.7, 0.65), block(0.1, 0.1, 0.2, 0.15)]).map((t) => t.length)).toEqual([1, 1]);
    expect(assignText([rect(0, 0, 1, 0.4), rect(0, 0.6, 1, 1)], [block(0.4, 0.5, 0.5, 0.58)]).map((t) => t.length)).toEqual([0, 1]);
  });
});

describe('page analysis', () => {
  const blank = (w: number, h: number, v: number): GreyPage => ({ g: new Uint8Array(w * h).fill(v), w, h });

  it('finds nothing on a blank or tiny page', () => {
    expect(findText(blank(200, 300, 255))).toEqual([]);
    expect(findText(blank(1, 1, 0))).toEqual([]);
    expect(findText(blank(3, 2, 128))).toEqual([]);
  });

  it('takes empty paper off a panel, but not more than allowed', () => {
    const p = blank(1000, 1000, 255);
    for (let y = 120; y < 400; y++) for (let x = 130; x < 880; x++) p.g[y * 1000 + x] = 40 + ((x * 7 + y * 13) % 150);
    const b = quadBounds(trimPanels(p, [rect(0.1, 0.1, 0.9, 0.42)])[0]);
    expect([b.x0, b.y0, b.x1, b.y1]).toEqual([0.13, 0.12, 0.88, 0.4]);
    expect(quadBounds(trimPanels(p, [rect(0, 0.1, 0.9, 0.42)])[0]).x0).toBeCloseTo(0.05, 9);
    expect(quadBounds(trimPanels(p, [rect(0, 0, 1, 1)])[0]).y1).toBeCloseTo(0.75, 9);
    // A neighbour's sliver beyond a gutter goes, unless no other panel has it.
    const two = blank(1000, 1000, 255);
    for (let y = 100; y < 600; y++) for (let x = 100; x < 900; x++) if (x < 600 || x >= 620) two.g[y * 1000 + x] = 40 + ((x * 7 + y * 13) % 150);
    expect(quadBounds(trimPanels(two, [rect(0.1, 0.1, 0.7, 0.6), rect(0.62, 0.1, 0.9, 0.6)])[0]).x1).toBeCloseTo(0.6, 9);
    expect(quadBounds(trimPanels(two, [rect(0.1, 0.1, 0.7, 0.6)])[0]).x1).toBeCloseTo(0.7, 9);
    const tilted: Quad = [[0.1, 0.1], [0.9, 0.12], [0.9, 0.42], [0.1, 0.4]];
    expect(trimPanels(p, [tilted])[0]).toBe(tilted);
  });
});

describe('clearing up stops', () => {
  const cases: (TidyCase & { joined: Quad[]; cleared: Quad[] })[] = JSON.parse(readFileSync(join(root, 'tidy.json'), 'utf8'));
  it('gives the expected panels', () => cases.forEach((c, i) => {
    same(joinQuiet(tidyPage(c), c.quads, c.text), c.joined, `case ${i} joined`);
    same(dropRepeats(tidyPage(c), c.quads, c.text), c.cleared, `case ${i} cleared`);
  }));

  // 500 x 750 page; `art` is busy, numbers are plain tones.
  const page = (...areas: TidyCase['areas']) => tidyPage({ w: 500, h: 750, areas, quads: [], text: [] });
  const word: TextBlock = { x0: 0.1, y0: 0.15, x1: 0.2, y1: 0.18, letter: 0.01 };

  it('puts a quiet end back on its panel, but not across a gutter', () => {
    const p = page([50, 75, 450, 300, 90], [50, 75, 250, 300, 'art']);
    expect(joinQuiet(p, [rect(0.1, 0.1, 0.5, 0.4), rect(0.5, 0.1, 0.9, 0.4)], [])).toEqual([rect(0.1, 0.1, 0.9, 0.4)]);
    const cut = page([50, 75, 450, 300, 90], [50, 75, 245, 300, 'art'], [245, 75, 252, 300, 255]);
    expect(joinQuiet(cut, [rect(0.1, 0.1, 0.5, 0.4), rect(0.5, 0.1, 0.9, 0.4)], [])).toHaveLength(2);
  });

  it('shows no empty paper, unless it is all there is', () => {
    const p = page([50, 75, 250, 300, 'art']), a = rect(0.1, 0.1, 0.5, 0.4), b = rect(0.6, 0.6, 0.9, 0.9);
    expect(joinQuiet(p, [a, b], [])).toEqual([a]);
    expect(joinQuiet(p, [b], [])).toEqual([b]);
  });

  it('drops insets without a border, keeps real ones and those with lettering', () => {
    const big = rect(0.05, 0.05, 0.95, 0.95), small = rect(0.3, 0.3, 0.6, 0.6);
    const plain = page([25, 37, 475, 713, 'art']), framed = page([25, 37, 475, 713, 'art'], [147, 222, 303, 453, 255], [150, 225, 300, 450, 'art']);
    expect(dropRepeats(plain, [big, small], [])).toEqual([big]);
    expect(dropRepeats(framed, [big, small], [])).toEqual([big, small]);
  });

  it('shows a doubled panel once and shrinks a panel to what its inset leaves free', () => {
    const p = page([50, 75, 450, 300, 'art']), a = rect(0.1, 0.1, 0.9, 0.4), b = rect(0.12, 0.11, 0.88, 0.39);
    expect(dropRepeats(p, [a, b], [word])).toHaveLength(1);
    const halves = page([50, 75, 450, 300, 'art'], [245, 75, 255, 300, 255]), left = rect(0.1, 0.1, 0.49, 0.4);
    const out = dropRepeats(halves, [a, left], []);
    expect(out).toHaveLength(2);
    expect(quadBounds(out[0]).x0).toBeCloseTo(0.5, 1);
  });

  it('does not join tilted panels into a full page', () => {
    const p = page([0, 0, 500, 750, 'art']);
    const a: Quad = [[0, 0], [0.25, 0], [0.7, 0.88], [0, 0.88]], b: Quad = [[0.25, 0], [1, 0], [1, 0.88], [0.7, 0.88]];
    expect(dropRepeats(p, [a, b], [])).toHaveLength(2);
  });
});
