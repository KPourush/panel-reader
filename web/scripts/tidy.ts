/** Made-up pages with panels to clear up; shared by the fixtures and the tests (Android: PageTest.kt). */
import type { GreyPage } from '../src/detect/text.ts';
import type { Quad, TextBlock } from '../src/detect/types.ts';
import { mulberry32 } from './raster.ts';

/** `areas` are painted one after the other on white: x0, y0, x1, y1 in px and a tone, or `art` for a busy pattern. */
export interface TidyCase { w: number; h: number; areas: [number, number, number, number, number | 'art'][]; quads: Quad[]; text: TextBlock[] }

export function tidyPage({ w, h, areas }: TidyCase): GreyPage {
  const g = new Uint8Array(w * h).fill(255);
  for (const [x0, y0, x1, y1, tone] of areas) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) g[y * w + x] = tone === 'art' ? 40 + ((x * 7 + y * 13) % 150) : tone;
  return { g, w, h };
}

/** Rows of panels, some cut in two, doubled, empty or with (false) insets. */
export function tidyCases(): TidyCase[] {
  const rnd = mulberry32(61), w = 200, h = 300;
  return Array.from({ length: 240 }, () => {
    const c: TidyCase = { w, h, areas: [], quads: [], text: [] };
    const put = (x0: number, y0: number, x1: number, y1: number, slant = 0) => c.quads.push([[x0 / w, y0 / h], [x1 / w, (y0 + slant) / h], [x1 / w, y1 / h], [x0 / w, (y1 - slant) / h]]);
    const word = (x0: number, y0: number) => c.text.push({ x0: (x0 + 8) / w, y0: (y0 + 8) / h, x1: (x0 + 28) / w, y1: (y0 + 14) / h, letter: 0.01 });
    const tone = (): number | 'art' => (rnd() < 0.5 ? 'art' : [0, 90, 170, 255][Math.floor(4 * rnd())]);
    const rows = 1 + Math.floor(3 * rnd()), rowH = Math.floor(290 / rows);
    for (let r = 0; r < rows; r++) {
      const x0 = 5 + Math.floor(10 * rnd()), x1 = 195 - Math.floor(10 * rnd()), y0 = 5 + r * rowH, y1 = y0 + rowH - 5, mid = Math.floor(x0 + (x1 - x0) * (0.2 + 0.6 * rnd()));
      const kind = Math.floor(7 * rnd());
      c.areas.push([x0, y0, x1, y1, 'art']);
      if (kind < 2) { // cut in two, with or without a gutter
        c.areas.push([mid, y0, x1, y1, tone()]);
        if (rnd() < 0.4) c.areas.push([mid - 2, y0, mid + 2, y1, 255]);
        put(x0, y0, mid, y1);
        put(mid, y0, x1, y1);
      } else if (kind === 2) { // the same panel twice
        put(x0, y0, x1, y1);
        put(x0 + 4, y0 + 3, x1 - Math.floor(30 * rnd()), y1 - 2);
      } else if (kind === 3) put(x0, y0, x1, y1, Math.floor(20 * rnd()));
      else { // insets, framed or not
        put(x0, y0, x1, y1);
        for (let k = 0; k < kind - 3; k++) {
          const a = x0 + Math.floor((x1 - x0 - 40) * rnd()), b = y0 + Math.floor((y1 - y0 - 50) * rnd()), e = Math.min(w, a + 30 + Math.floor(110 * rnd())), f = Math.min(h, b + 40 + Math.floor(100 * rnd()));
          if (rnd() < 0.6) c.areas.push([a, b, e, f, 255], [Math.min(e, a + 3), Math.min(f, b + 3), Math.max(a, e - 3), Math.max(b, f - 3), tone()]);
          put(a, b, e, f);
          if (rnd() < 0.4) word(a, b);
        }
      }
      if (rnd() < 0.5) word(x0, y0);
    }
    return c;
  });
}
