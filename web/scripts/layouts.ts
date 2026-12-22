/** How a whole page is laid out on test screens; shared by the fixtures and the tests (Android: PageTest.kt). */
import { quadBounds } from '../src/detect/geometry.ts';
import { assignText, layoutPanel, type Rect, type Screen, type Stop } from '../src/detect/layout.ts';
import { orderPanels } from '../src/detect/order.ts';
import type { PageInfo } from '../src/detect/page.ts';
import type { TextBlock } from '../src/detect/types.ts';
import { mulberry32 } from './raster.ts';

/** Phone upright, phone sideways with large letters, and a small upright screen that needs several stops. */
export const SCREENS: Screen[] = [{ w: 412, h: 915, letter: 10, gap: 8 }, { w: 915, h: 412, letter: 13, gap: 8 }, { w: 300, h: 420, letter: 13, gap: 8 }];

export function layoutPage(info: PageInfo, W: number, H: number, screen: Screen, rtl: boolean): Stop[][] {
  const quads = orderPanels(info.quads, rtl), text = assignText(quads, info.text);
  return quads.map((q, i) => layoutPanel(quadBounds(q), text[i], W, H, screen, rtl));
}

export interface LayoutCase { panel: Rect; blocks: TextBlock[]; W: number; H: number; screen: Screen; rtl: boolean }

/** Made-up panels with lettering in all amounts, so that every kind of layout comes up. */
export function layoutCases(): LayoutCase[] {
  const rnd = mulberry32(77);
  const screens: Screen[] = [...SCREENS, { w: 412, h: 915, letter: 16, gap: 8 }, { w: 800, h: 1280, letter: 13, gap: 8 }];
  return Array.from({ length: 80 }, (_, i) => {
    const W = 1040, H = 1600, letter = 0.0065 + 0.003 * rnd();
    const full = i % 8 === 7; // a tall strip packed with lettering
    const x0 = 0.5 * rnd(), y0 = full ? 0 : 0.5 * rnd(), x1 = full ? x0 + 0.5 : x0 + 0.2 + (0.8 - x0) * rnd(), y1 = full ? 1 : y0 + 0.1 + (0.9 - y0) * rnd();
    const blocks = Array.from({ length: full ? 12 : Math.floor(1 + 9 * rnd() * rnd()) }, (_, k) => {
      if (full) return { x0: x0 + 0.02, y0: 0.01 + k / 12, x1: x1 - 0.02 - 0.05 * rnd(), y1: 0.07 + k / 12, letter };
      const w = letter * (H / W) * (3 + 20 * rnd()), h = letter * (1 + 1.5 * Math.floor(6 * rnd()));
      const x = x0 + (x1 - x0) * rnd() - w / 3, y = y0 + (y1 - y0) * rnd() - h / 3;
      return { x0: Math.max(0, x), y0: Math.max(0, y), x1: Math.min(1, x + w), y1: Math.min(1, y + h), letter: letter * (0.9 + 0.2 * rnd()) };
    });
    return { panel: { x0, y0, x1, y1 }, blocks, W, H, screen: full ? screens[(i >> 3) % 2 === 0 ? 0 : 3] : screens[i % screens.length], rtl: i % 3 === 2 };
  });
}
