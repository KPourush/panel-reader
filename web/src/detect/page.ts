/** Everything the reader needs to know about a page. Pure; same as android detect/Page.kt. */
import { detectRegions, toGrey } from './detector.ts';
import { findText, trimPanels, type GreyPage } from './text.ts';
import type { PageKind, Quad, RgbaImage, TextBlock } from './types.ts';

/** Page height the lettering is looked for at: capitals are then about 13 px high. */
export const TEXT_HEIGHT = 1600;

export interface PageInfo { kind: PageKind; quads: Quad[]; text: TextBlock[] }

/** `small` is what the panel detector sees, `large` the same page up to TEXT_HEIGHT px high. */
export function analysePage(small: RgbaImage, large: GreyPage): PageInfo {
  const det = detectRegions(small);
  return { kind: det.kind, quads: trimPanels(large, det.quads), text: findText(large) };
}

/** The page in grey, at most TEXT_HEIGHT px high. */
export function textPage(img: RgbaImage): GreyPage {
  return toGrey(img, Math.round((TEXT_HEIGHT * Math.max(img.width, img.height)) / img.height));
}
