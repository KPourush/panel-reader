/** A point in normalised page coordinates (0..1). */
export type Pt = [number, number];
/** Four corners, clockwise on screen, starting at the top-left-most corner. */
export type Quad = [Pt, Pt, Pt, Pt];

export interface RgbaImage {
  width: number;
  height: number;
  /** RGBA, 4 bytes per pixel, row-major. */
  data: Uint8Array | Uint8ClampedArray;
}

export type PageKind = 'panels' | 'splash' | 'no-gutter' | 'empty';

export interface Detection {
  /** Panels in detection order (not reading order). */
  quads: Quad[];
  kind: PageKind;
  /** Estimated gutter grey level (0..255). */
  gutter: number;
}

/** Bump when detection output changes, to invalidate cached results. */
export const DETECTOR_VERSION = 2;

export interface Params {
  /** Long side of the working image, in px. */
  targetLongSide: number;
  /** Width of the outer border band used to estimate the gutter colour. */
  borderBand: number;
  /** Max grey-level distance from the gutter colour that still counts as gutter. */
  gutterTolerance: number;
  /** Fraction of border pixels that must match the gutter colour, otherwise the page has no gutter. */
  minBorderAgreement: number;
  /**
   * Mixed pages (some panels on a white/black gutter, others bleeding off the edge): if at least this
   * fraction of the border is near-white (or near-black), use that as the gutter instead.
   */
  minPartialAgreement: number;
  /** Grey level at or above which a border pixel counts as near-white (and at or below 255 minus it, near-black). */
  paperLevel: number;
  /** On mixed pages every panel must fill at least this fraction of its quad, otherwise the page is treated as having no gutter. */
  minPartialSolidity: number;
  /** On mixed pages no two panels may overlap by more than this fraction of the smaller one. */
  maxPartialOverlap: number;
  /** Morphological close radius in px (closes gaps up to 2*r in panel borders). */
  closeRadius: number;
  /** Blobs smaller than this fraction of the page are not panels. */
  minPanelFraction: number;
  /** A small blob within this distance (fraction of the long side) of a panel is merged into it. */
  touchFraction: number;
  /** One blob covering more than this fraction of the page means a splash page. */
  splashFraction: number;
  /** A row/column whose occupancy is below this ratio of its neighbours is a neck to cut. */
  splitRatio: number;
  /** Neighbour window for neck detection (fraction of the long side). */
  splitWindowFraction: number;
  /** Max number of neck cuts per page. */
  maxSplits: number;
  /** Reading order: shrink boxes by this fraction of their size before looking for gaps. */
  orderSlack: number;
}

export const DEFAULT_PARAMS: Params = {
  targetLongSide: 1000,
  borderBand: 4,
  gutterTolerance: 48,
  minBorderAgreement: 0.6,
  minPartialAgreement: 0.2,
  paperLevel: 200,
  minPartialSolidity: 0.7,
  maxPartialOverlap: 0.15,
  closeRadius: 2,
  minPanelFraction: 0.015,
  touchFraction: 0.01,
  splashFraction: 0.85,
  splitRatio: 0.4,
  splitWindowFraction: 0.04,
  maxSplits: 32,
  orderSlack: 0.12,
};
