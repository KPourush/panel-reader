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
export const DETECTOR_VERSION = 6;

export interface Params {
  /** Long side of the working image, in px. */
  targetLongSide: number;
  /** Width of the outer border band used to estimate the gutter colour. */
  borderBand: number;
  /** Max grey-level distance from the gutter colour that still counts as gutter. */
  gutterTolerance: number;
  /** Stricter limit for a gutter colour that is neither near-white nor near-black. */
  colorGutterTolerance: number;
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
  /** Border lines: grey step across a line. */
  lineContrast: number;
  /** Border lines: shortest straight run that counts (fraction of the long side), and the gap it may have, in px. */
  lineRunFraction: number;
  lineGap: number;
  /** Border lines: px of sideways tolerance. */
  lineReach: number;
  /** Cut where at least this share of the line across a region is border (flat black/white doesn't count against it)... */
  cutScore: number;
  /** ...or this share in regions smaller than `largeRegion` of the page, which are likely one panel. */
  cutScoreSmall: number;
  largeRegion: number;
  /** ...and at least this share of the full length really is border. */
  cutMinSupport: number;
  /** Smallest panel side a cut may leave (fraction of the long side). */
  minCutSide: number;
  /** Same two limits for a region covering (nearly) the whole page: better one doubtful cut than showing the full page. */
  cutScorePage: number;
  cutMinSupportPage: number;
  maxLineSplits: number;
  /** Insets: share of each side that must be border, smallest side, smallest page share, largest region share, lines tried. */
  insetScore: number;
  /** ...the same on a page that could not be split otherwise. */
  insetScorePage: number;
  minInsetSide: number;
  minInsetFraction: number;
  maxInsetShare: number;
  maxInsetLines: number;
  /** Insets: how much size counts against how well the sides match (sum of four shares). */
  insetSizeWeight: number;
  /** Only look for insets in regions at least this share of the page. */
  minInsetRegion: number;
  /** A quad must contain at least this share of its panel, otherwise the panel's box is used. */
  minQuadCover: number;
  /** Tilted lines: smallest grey step that counts as an edge. */
  tiltContrast: number;
  /** ...share of the line that must lie on edges, for a whole page, large and smaller regions. */
  tiltScorePage: number;
  tiltScore: number;
  tiltScoreSmall: number;
  /** ...the same without discounting plain black or white stretches. */
  tiltMinSupportPage: number;
  tiltMinSupport: number;
  /** ...only look in regions at least this share of the page. */
  minTiltRegion: number;
  /** ...both parts must be at least this share of the page. */
  minTiltPart: number;
  /** ...and at least this share of the region they are cut from (unless that is the whole page). */
  minTiltShare: number;
  /** ...how many of the most-voted lines are checked closely. */
  tiltTries: number;
  /** ...share of the line that must be white, or black. */
  tiltWhite: number;
  tiltBlack: number;
  /** ...score needed when the line only cuts off a corner. */
  tiltCornerWhite: number;
  tiltCornerBlack: number;
  /** A page's only panel must cover this share of it, otherwise the whole page is shown. */
  minSinglePanel: number;
  /** ...and fill at least this share of that box. */
  minQuadFill: number;
  /** A blob keeps a slanted shape only if it fills this share of it; otherwise it gets a straight box. */
  minQuadSolid: number;
  /** A shape that fills this share of its box is not really slanted: use the box. */
  straightFill: number;
  /** A part that is this much plain black or white paper is not a panel. */
  blankFraction: number;
  /** Reading order: shrink boxes by this fraction of their size before looking for gaps. */
  orderSlack: number;
}

export const DEFAULT_PARAMS: Params = {
  targetLongSide: 1000,
  borderBand: 4,
  gutterTolerance: 48,
  colorGutterTolerance: 16,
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
  lineContrast: 24,
  lineRunFraction: 0.06,
  lineGap: 3,
  lineReach: 2,
  cutScore: 0.75,
  cutScoreSmall: 0.92,
  largeRegion: 0.4,
  cutMinSupport: 0.6,
  minCutSide: 0.09,
  cutScorePage: 0.62,
  cutMinSupportPage: 0.5,
  maxLineSplits: 40,
  insetScore: 0.85,
  insetScorePage: 0.75,
  minInsetSide: 0.12,
  minInsetFraction: 0.03,
  maxInsetShare: 0.75,
  maxInsetLines: 24,
  insetSizeWeight: 0.2,
  minInsetRegion: 0.3,
  minQuadCover: 0.97,
  tiltContrast: 16,
  tiltScorePage: 0.5,
  tiltScore: 0.65,
  tiltScoreSmall: 0.85,
  tiltMinSupportPage: 0.4,
  tiltMinSupport: 0.5,
  minTiltRegion: 0.2,
  minTiltPart: 0.05,
  minTiltShare: 0.2,
  tiltTries: 24,
  tiltWhite: 0.8,
  tiltBlack: 0.86,
  tiltCornerWhite: 0.8,
  tiltCornerBlack: 0.95,
  minSinglePanel: 0.7,
  minQuadFill: 0.75,
  minQuadSolid: 0.96,
  straightFill: 0.96,
  blankFraction: 0.94,
  orderSlack: 0.12,
};

/** A piece of lettering: its box and the height of its capitals, as fractions of the page (height for `letter`). */
export interface TextBlock { x0: number; y0: number; x1: number; y1: number; letter: number }

/** Sizes are fractions of the page height unless noted. */
export interface TextParams {
  /** Radius of the surroundings a pixel is compared with, and how much darker or brighter ink must be. */
  meanRadius: number;
  inkContrast: number;
  /** Letter height limits. */
  minLetter: number;
  maxLetter: number;
  /** A piece may be this many times wider than high (letters that touch), and its ink fills between these shares of its box. */
  maxWide: number;
  minInk: number;
  maxInk: number;
  /** Lines: gap between pieces (in letter heights), height ratio, vertical drift, fewest letters. */
  wordGap: number;
  sameHeight: number;
  lineDrift: number;
  minLineLetters: number;
  /** Lettering score a line needs, and the one at least one line of its block needs. */
  weakLine: number;
  sureLine: number;
  /** Blocks: height ratio, gap between lines (in letter heights), fewest letters. */
  blockHeights: number;
  leading: number;
  /** ...share of the shorter line that must lie over or under the other. */
  overlap: number;
  minBlockLetters: number;
  /** Short words in a balloon of their own: letter count, lowest score, size against the page's usual letters (or `usualLetter`)... */
  minShortLetters: number;
  maxShortLetters: number;
  shortLine: number;
  shortSize: number;
  usualLetter: number;
  /** ...and this share of the surroundings (in letter heights) must be at least this bright (or as dark). */
  shortPlain: number;
  shortPad: number;
  shortTone: number;
  /** ...while this share of the ink is at least this dark (or as bright). */
  shortFull: number;
  /** ...and this share of the rows must cross three strokes or more. */
  shortStrokes: number;
  shortInk: number;
  /** Trimming panels: how white (or black) paper is, share of a row that must be paper, most to take off a side (share of the page) for a panel and for a whole page. */
  paper: number;
  emptyShare: number;
  maxTrim: number;
  maxTrimPage: number;
  /** Strip of a panel beyond a gutter: largest share of its side, and share of the strip another panel must cover. */
  maxStrip: number;
  stripTaken: number;
}

export const DEFAULT_TEXT_PARAMS: TextParams = {
  meanRadius: 0.009,
  inkContrast: 28,
  minLetter: 0.0045,
  maxLetter: 0.022,
  maxWide: 8,
  minInk: 0.12,
  maxInk: 0.85,
  wordGap: 1.3,
  sameHeight: 1.6,
  lineDrift: 0.3,
  minLineLetters: 2,
  weakLine: -3,
  sureLine: -1,
  blockHeights: 1.6,
  leading: 1.2,
  overlap: 0.4,
  minBlockLetters: 4,
  minShortLetters: 2,
  maxShortLetters: 7,
  shortLine: -7,
  shortSize: 1.35,
  usualLetter: 0.0081,
  shortPlain: 0.75,
  shortPad: 0.7,
  shortTone: 225,
  shortFull: 0.35,
  shortStrokes: 0.6,
  shortInk: 60,
  paper: 215,
  emptyShare: 0.99,
  maxTrim: 0.05,
  maxTrimPage: 0.25,
  maxStrip: 0.3,
  stripTaken: 0.8,
};
