/** Tiny RGBA rasteriser for synthetic test pages (no copyrighted material). */
export type RGB = [number, number, number];
export type P = [number, number];

/** 5x7 dot capitals, one number per row. */
const FONT: Record<string, number[]> = {
  A: [14, 17, 17, 31, 17, 17, 17], B: [30, 17, 17, 30, 17, 17, 30], C: [14, 17, 16, 16, 16, 17, 14], D: [30, 17, 17, 17, 17, 17, 30],
  E: [31, 16, 16, 30, 16, 16, 31], F: [31, 16, 16, 30, 16, 16, 16], G: [14, 17, 16, 23, 17, 17, 15], H: [17, 17, 17, 31, 17, 17, 17],
  I: [14, 4, 4, 4, 4, 4, 14], K: [17, 18, 20, 24, 20, 18, 17], L: [16, 16, 16, 16, 16, 16, 31], M: [17, 27, 21, 21, 17, 17, 17],
  N: [17, 25, 21, 19, 17, 17, 17], O: [14, 17, 17, 17, 17, 17, 14], P: [30, 17, 17, 30, 16, 16, 16], R: [30, 17, 17, 30, 20, 18, 17],
  S: [15, 16, 16, 14, 1, 1, 30], T: [31, 4, 4, 4, 4, 4, 4], U: [17, 17, 17, 17, 17, 17, 14], V: [17, 17, 17, 17, 17, 10, 4],
  W: [17, 17, 17, 21, 21, 27, 17], Y: [17, 17, 10, 4, 4, 4, 4], '.': [0, 0, 0, 0, 0, 4, 4], '!': [4, 4, 4, 4, 4, 0, 4],
};

export class Canvas {
  readonly w: number;
  readonly h: number;
  readonly data: Uint8Array;
  constructor(w: number, h: number, bg: RGB) {
    this.w = w;
    this.h = h;
    this.data = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) this.set(i, bg);
  }
  private set(i: number, c: RGB) {
    this.data[i * 4] = c[0];
    this.data[i * 4 + 1] = c[1];
    this.data[i * 4 + 2] = c[2];
    this.data[i * 4 + 3] = 255;
  }
  /** Fill pixels whose centre lies inside `poly` (and inside `clip` if given). */
  fillPoly(poly: P[], c: RGB, clip?: P[]) {
    const ys = poly.map((p) => p[1]);
    const y0 = Math.max(0, Math.floor(Math.min(...ys)));
    const y1 = Math.min(this.h - 1, Math.ceil(Math.max(...ys)));
    for (let y = y0; y <= y1; y++) {
      const cy = y + 0.5;
      const xs: number[] = [];
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length];
        if ((a[1] <= cy && b[1] > cy) || (b[1] <= cy && a[1] > cy)) {
          xs.push(a[0] + ((cy - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
        }
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const xa = Math.max(0, Math.ceil(xs[k] - 0.5));
        const xb = Math.min(this.w - 1, Math.floor(xs[k + 1] - 0.5));
        for (let x = xa; x <= xb; x++) {
          if (clip && !inside(clip, x + 0.5, cy)) continue;
          this.set(y * this.w + x, c);
        }
      }
    }
  }
  fillEllipse(cx: number, cy: number, rx: number, ry: number, c: RGB, clip?: P[]) {
    const y0 = Math.max(0, Math.floor(cy - ry)), y1 = Math.min(this.h - 1, Math.ceil(cy + ry));
    const x0 = Math.max(0, Math.floor(cx - rx)), x1 = Math.min(this.w - 1, Math.ceil(cx + rx));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = (x + 0.5 - cx) / rx, dy = (y + 0.5 - cy) / ry;
        if (dx * dx + dy * dy > 1) continue;
        if (clip && !inside(clip, x + 0.5, y + 0.5)) continue;
        this.set(y * this.w + x, c);
      }
    }
  }
  rect(x0: number, y0: number, x1: number, y1: number, c: RGB) {
    this.fillPoly([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], c);
  }
  /** Block capitals, `k` px per dot: 7k px high. Returns the width drawn. */
  text(str: string, x: number, y: number, k: number, c: RGB): number {
    [...str].forEach((ch, i) => (FONT[ch] ?? []).forEach((bits, r) => {
      for (let b = 0; b < 5; b++) if (bits & (16 >> b)) this.rect(x + (i * 6 + b) * k, y + r * k, x + (i * 6 + b + 1) * k, y + (r + 1) * k, c);
    }));
    return (str.length * 6 - 1) * k;
  }
  /** Deterministic speckle noise: ~6% of pixels shifted by up to +-2*amp, like a scan (sparse so PNGs stay small). */
  noise(amp: number, rnd: () => number) {
    for (let i = 0; i < this.w * this.h; i++) {
      if (rnd() > 0.06) continue;
      const d = Math.round((rnd() * 2 - 1) * amp * 2);
      for (let c = 0; c < 3; c++) {
        const v = this.data[i * 4 + c] + d;
        this.data[i * 4 + c] = v < 0 ? 0 : v > 255 ? 255 : v;
      }
    }
  }
}

export function inside(poly: P[], x: number, y: number): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}

/** Keep the part of a convex polygon where a*x + b*y + c >= 0 (Sutherland-Hodgman). */
export function clipHalf(poly: P[], a: number, b: number, c: number): P[] {
  const out: P[] = [];
  const f = (p: P) => a * p[0] + b * p[1] + c;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const fp = f(p), fq = f(q);
    if (fp >= 0) out.push(p);
    if ((fp >= 0) !== (fq >= 0)) {
      const t = fp / (fp - fq);
      out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]);
    }
  }
  return out;
}

/** Inset a convex clockwise-on-screen polygon by d px (offset every edge inwards). */
export function inset(poly: P[], d: number): P[] {
  let out = [...poly];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const p = poly[i], q = poly[(i + 1) % n];
    const ex = q[0] - p[0], ey = q[1] - p[1];
    const len = Math.hypot(ex, ey);
    // inward normal for clockwise-on-screen (y down) polygons
    const nx = -ey / len, ny = ex / len;
    out = clipHalf(out, nx, ny, -(nx * p[0] + ny * p[1]) - d);
  }
  return out;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
