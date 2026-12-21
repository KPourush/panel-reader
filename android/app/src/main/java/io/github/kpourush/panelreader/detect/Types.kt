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
const val DETECTOR_VERSION = 2

/** See web/src/detect/types.ts for what each parameter does. */
data class Params(
    val targetLongSide: Int = 1000,
    val borderBand: Int = 4,
    val gutterTolerance: Int = 48,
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
    val orderSlack: Double = 0.12,
)
