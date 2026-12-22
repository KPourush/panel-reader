package io.github.kpourush.panelreader.detect

/** A point in normalised page coordinates (0..1). */
data class Pt(val x: Double, val y: Double)

/** Four corners, clockwise on screen, starting at the top-left-most corner. */
typealias Quad = List<Pt>

/** RGBA, 4 bytes per pixel, row-major. */
class RgbaImage(val width: Int, val height: Int, val data: ByteArray)

enum class PageKind(val id: String) {
    PANELS("panels"), SPLASH("splash"), NO_GUTTER("no-gutter"), EMPTY("empty");

    companion object {
        fun of(id: String) = entries.first { it.id == id }
    }
}

class Detection(
    /** Panels in detection order (not reading order). */
    val quads: List<Quad>,
    val kind: PageKind,
    /** Estimated gutter grey level (0..255). */
    val gutter: Int,
)

/** Bump when detection output changes, to invalidate cached results. Same as the web app. */
const val DETECTOR_VERSION = 3

/** See web/src/detect/types.ts for what each parameter does. */
data class Params(
    val targetLongSide: Int = 1000,
    val borderBand: Int = 4,
    val gutterTolerance: Int = 48,
    val colorGutterTolerance: Int = 16,
    val minBorderAgreement: Double = 0.6,
    val minPartialAgreement: Double = 0.2,
    val paperLevel: Int = 200,
    val minPartialSolidity: Double = 0.7,
    val maxPartialOverlap: Double = 0.15,
    val closeRadius: Int = 2,
    val minPanelFraction: Double = 0.015,
    val touchFraction: Double = 0.01,
    val splashFraction: Double = 0.85,
    val splitRatio: Double = 0.4,
    val splitWindowFraction: Double = 0.04,
    val maxSplits: Int = 32,
    val lineContrast: Int = 24,
    val lineRunFraction: Double = 0.06,
    val lineGap: Int = 3,
    val lineReach: Int = 2,
    val cutScore: Double = 0.75,
    val cutScoreSmall: Double = 0.92,
    val largeRegion: Double = 0.4,
    val cutMinSupport: Double = 0.6,
    val minCutSide: Double = 0.09,
    val cutScorePage: Double = 0.62,
    val cutMinSupportPage: Double = 0.5,
    val maxLineSplits: Int = 40,
    val insetScore: Double = 0.85,
    val minInsetSide: Double = 0.12,
    val minInsetFraction: Double = 0.03,
    val maxInsetShare: Double = 0.75,
    val maxInsetLines: Int = 24,
    val insetSizeWeight: Double = 0.2,
    val minInsetRegion: Double = 0.3,
    val minQuadCover: Double = 0.97,
    val minQuadFill: Double = 0.75,
    val minQuadSolid: Double = 0.96,
    val straightFill: Double = 0.96,
    val blankFraction: Double = 0.94,
    val orderSlack: Double = 0.12,
)
