package panelinspect.vision

/** A point in pixels (image) or millimetres (panel). */
data class P(val x: Double, val y: Double) {
    operator fun minus(o: P) = P(x - o.x, y - o.y)
    operator fun plus(o: P) = P(x + o.x, y + o.y)
    fun dist(o: P) = Math.hypot(x - o.x, y - o.y)
}

/** Colour range of the defect stickers, in OpenCV HSV units (hue 0..180, saturation and value 0..255). */
data class HsvRange(val hMin: Int = 35, val hMax: Int = 85, val sMin: Int = 70, val vMin: Int = 50)

/**
 * The settings the image processing needs. Corner markers are printed labels: a black ArUco square of
 * [markerSizeMm] with a white margin of [markerMarginMm]; the label's outer corner is placed on the panel's corner.
 * [markerIds] are the ids for the top-left, top-right, bottom-right and bottom-left corners.
 */
data class VisionParams(
    val stickerColor: HsvRange = HsvRange(),
    val stickerDiameterMm: Double = 20.0,
    val stickerTolerance: Double = 0.20,
    val markerSizeMm: Double = 30.0,
    val markerMarginMm: Double = 5.0,
    val markerIds: List<Int> = listOf(0, 1, 2, 3),
    val minStickerPx: Double = 8.0,
    val insideMarginMm: Double = 10.0,
)

/** A green round blob: centre, ellipse axes and angle (degrees, of the first axis) in pixels. */
data class Blob(val c: P, val axisA: Double, val axisB: Double, val angleDeg: Double, val areaPx: Double) {
    val major get() = maxOf(axisA, axisB)
    val minor get() = minOf(axisA, axisB)
}

data class Marker(val id: Int, val corners: List<P>) {
    val center get() = P(corners.sumOf { it.x } / 4, corners.sumOf { it.y } / 4)
    val sidePx get() = (0 until 4).map { corners[it].dist(corners[(it + 1) % 4]) }.average()
}

/** Where the panel is in the image and its size; the homographies map image pixels to panel millimetres and back. */
data class PanelFit(
    val corners: List<P>,
    val lengthMm: Double,
    val widthMm: Double,
    val measuredLengthMm: Double,
    val measuredWidthMm: Double,
    val uncertaintyMm: Double,
    val rmsPx: Double,
    val imageToPanel: Homography,
    val panelToImage: Homography,
)

/**
 * A green sticker found in a photo. [quality]: "exact" (inside the markers used), "approximate" (outside them, or
 * few markers), "none" (no position: the inspector picks the zone).
 */
data class Sticker(
    val blob: Blob,
    val mm: P?,
    val diameterMm: Double?,
    val zone: String?,
    val insidePanel: Boolean,
    val quality: String = if (mm != null) "exact" else "none",
    /** On a 3D scan: the point on the panel surface (panel frame, mm); [mm] then holds along and across. */
    val p3: V3? = null,
)

/**
 * A marker of a marker map (on the inspection plate, on the tool, or stuck on the panel): its number and the
 * position of its centre in mm, measured along the surface. Markers are stuck upright: the top of the printed
 * marker towards y = 0.
 */
data class MapMarker(val id: Int, val x: Double, val y: Double)

data class OverviewResult(
    val width: Int,
    val height: Int,
    val markers: List<Marker>,
    val panel: PanelFit?,
    val stickers: List<Sticker>,
    val rejectedBlobs: Int,
    val messages: List<String>,
    /** On a 3D scan: where the photo was taken from, and its focal length in pixels. */
    val pose: Pose? = null,
    val focalPx: Double? = null,
)

data class CloseUpResult(val sticker: Blob, val mmPerPx: Double)
