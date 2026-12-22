import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { detectPanels, detectRegions, findNeck, toGrey } from './detector.ts';
import { convexHull, mergeQuads, normaliseQuad, quadBounds, reduceToQuad, signedArea } from './geometry.ts';
import { orderPanels } from './order.ts';
import type { Pt, Quad } from './types.ts';

const root = join(__dirname, '..', '..', '..', 'fixtures');

interface Fixture {
  name: string;
  image: string;
  rtl: boolean;
  truth: { kind: string; boxes: [number, number, number, number][] };
  golden: { kind: string; quads: Quad[] };
}

function load(name: string) {
  const fx: Fixture = JSON.parse(readFileSync(join(root, 'expected', name), 'utf8'));
  const png = PNG.sync.read(readFileSync(join(root, fx.image)));
  return { fx, img: { width: png.width, height: png.height, data: png.data } };
}

function iou(q: Quad, b: [number, number, number, number]): number {
  const a = quadBounds(q);
  const ix = Math.max(0, Math.min(a.x1, b[2]) - Math.max(a.x0, b[0]));
  const iy = Math.max(0, Math.min(a.y1, b[3]) - Math.max(a.y0, b[1]));
  const inter = ix * iy;
  const ua = (a.x1 - a.x0) * (a.y1 - a.y0) + (b[2] - b[0]) * (b[3] - b[1]) - inter;
  return inter / ua;
}

describe('fixtures', () => {
  const files = readdirSync(join(root, 'expected')).filter((f) => f.endsWith('.json'));
  it('has fixtures', () => expect(files.length).toBeGreaterThanOrEqual(10));

  for (const file of files) {
    it(file.replace('.json', ''), () => {
      const { fx, img } = load(file);
      const det = detectRegions(img);
      const quads = orderPanels(det.quads, fx.rtl);
      expect(det.kind).toBe(fx.truth.kind);
      expect(quads.length).toBe(fx.truth.boxes.length);
      // order: the i-th panel overlaps the i-th expected box
      quads.forEach((q, i) => expect(iou(q, fx.truth.boxes[i]), `panel ${i + 1}`).toBeGreaterThan(0.85));
      // golden output (shared with the Kotlin port)
      expect(quads.length).toBe(fx.golden.quads.length);
      quads.forEach((q, i) => q.forEach((p, k) => {
        expect(p[0]).toBeCloseTo(fx.golden.quads[i][k][0], 9);
        expect(p[1]).toBeCloseTo(fx.golden.quads[i][k][1], 9);
      }));
    });
  }

  const noLines = { cutScore: 2, cutScoreSmall: 2, cutScorePage: 2, insetScore: 2, insetScorePage: 2, minTiltRegion: 2 };

  it('needs border lines to separate overlapping panels', () => {
    const { img } = load('staggered.json');
    expect(detectRegions(img).quads.length).toBe(5);
    expect(detectRegions(img, noLines).quads.length).toBeLessThan(5);
  });

  it('cuts along tilted borders', () => {
    const { img } = load('tilted.json');
    expect(detectRegions(img).quads.length).toBe(4);
    expect(detectRegions(img, { minTiltRegion: 2 }).quads.length).toBe(1);
  });

  it('cuts speech bubbles that bridge gutters', () => {
    const { img } = load('bubbles.json');
    expect(detectRegions(img).quads.length).toBe(4);
    expect(detectRegions(img, { splitRatio: 0, ...noLines }).quads.length).toBe(2); // without the neck cut, 3 panels fuse
  });

  it('manga mode reverses columns but keeps rows', () => {
    const { img } = load('grid-2x3.json');
    const ltr = detectPanels(img);
    const rtl = detectPanels(img, { rtl: true });
    expect(rtl.map((q) => quadBounds(q).x0 > 0.5)).toEqual([true, false, true, false, true, false]);
    expect(ltr.map((q) => quadBounds(q).x0 > 0.5)).toEqual([false, true, false, true, false, true]);
  });
});

describe('pieces', () => {
  it('downscales with a box filter to the target long side', () => {
    const data = new Uint8Array(2000 * 1000 * 4).fill(200);
    const g = toGrey({ width: 2000, height: 1000, data }, 1000);
    expect([g.w, g.h]).toEqual([1000, 500]);
    expect(g.g.every((v) => v === 200)).toBe(true);
  });

  it('keeps small pages at their size', () => {
    const g = toGrey({ width: 300, height: 400, data: new Uint8Array(300 * 400 * 4) }, 1000);
    expect([g.w, g.h]).toEqual([300, 400]);
  });

  it('finds the middle of a flat neck', () => {
    const occ = Int32Array.from([100, 100, 100, 10, 10, 10, 10, 10, 100, 100, 100]);
    expect(findNeck(occ, 4)).toEqual([5, 0.1]);
  });

  it('reduces a hull to an enclosing quad', () => {
    // an octagon-ish blob around a rotated square
    const pts: Pt[] = [];
    for (let a = 0; a < 360; a += 7) {
      const r = 10 + 2 * Math.cos(4 * (a * Math.PI) / 180);
      pts.push([50 + r * Math.cos((a * Math.PI) / 180), 50 + r * Math.sin((a * Math.PI) / 180)]);
    }
    const hull = convexHull(pts);
    const q = reduceToQuad(hull)!;
    expect(q.length).toBe(4);
    expect(Math.abs(signedArea(q))).toBeGreaterThanOrEqual(Math.abs(signedArea(hull)) - 1e-9);
  });

  it('normalises corner order clockwise from top-left', () => {
    const q = normaliseQuad([[1, 1], [0, 1], [0, 0], [1, 0]]);
    expect(q).toEqual([[0, 0], [1, 0], [1, 1], [0, 1]]);
  });

  it('merges two quads into one around both', () => {
    const m = mergeQuads([[[0, 0], [0.4, 0], [0.4, 0.5], [0, 0.5]], [[0.5, 0], [1, 0], [1, 0.5], [0.5, 0.5]]]);
    expect(quadBounds(m)).toEqual({ x0: 0, y0: 0, x1: 1, y1: 0.5 });
  });

  it('orders a staggered layout: tall left panel, two stacked right', () => {
    const r = (x0: number, y0: number, x1: number, y1: number): Quad => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    const tall = r(0, 0, 0.45, 1), top = r(0.55, 0, 1, 0.45), bottom = r(0.55, 0.55, 1, 1);
    expect(orderPanels([bottom, tall, top], false)).toEqual([tall, top, bottom]);
    expect(orderPanels([bottom, tall, top], true)).toEqual([top, bottom, tall]);
  });
});
