package panelinspect.app

import kotlinx.serialization.Serializable
import panelinspect.vision.HsvRange
import panelinspect.vision.MapMarker
import panelinspect.vision.VisionParams

@Serializable
data class StickerColor(val hMin: Int = 35, val hMax: Int = 85, val sMin: Int = 70, val vMin: Int = 50)

@Serializable
data class PanelType(
    val partNumber: String,
    val name: String,
    val lengthMm: Double,
    val widthMm: Double,
    val rows: Int = 4,
    val cols: Int = 6,
)

@Serializable
data class DefectType(val code: String, val name: String)

@Serializable
data class MapMarkerDef(val id: Int, val x: Double, val y: Double)

/**
 * A marker map: markers fixed on the inspection plate, on a tool, or stuck on the panel as a grid. Positions are the
 * marker centres in mm along the surface; [panelX], [panelY]: where the panel's top-left corner is on the map.
 */
@Serializable
data class MarkerMap(
    val name: String,
    val kind: String = "tool",
    val markerSizeMm: Double = 50.0,
    val panelX: Double = 0.0,
    val panelY: Double = 0.0,
    val markers: List<MapMarkerDef> = emptyList(),
) {
    fun vision() = markers.map { MapMarker(it.id, it.x, it.y) }
}

/** Camera: "auto", "lock" (focus, exposure and white balance locked after aiming) or "manual". */
@Serializable
data class CameraPreset(
    val mode: String = "lock",
    val iso: Int = 200,
    val exposureMs: Double = 10.0,
    val manualFocus: Boolean = false,
    val focusDiopters: Float = 5f,
)

/**
 * Every setting of the app, with its default: the defaults are the easiest set-up (4 corner labels on the panel,
 * one overview photo). Each decision of the design is a setting; see the decision graph in the README.
 */
@Serializable
data class AppSettings(
    // locating the stickers: "corners" (4 labels on the panel corners), "map" (a marker map), "manual" (zones by hand)
    val locating: String = "corners",
    val markerMaps: List<MarkerMap> = listOf(sampleToolMap()),
    val activeMap: String = "Sample tool 3000 × 1800",
    val mergeDistanceMm: Double = 30.0,
    // defect stickers
    val stickerColor: StickerColor = StickerColor(),
    val stickerDiameterMm: Double = 20.0,
    val stickerTolerancePct: Double = 20.0,
    val stickerPlacement: String = "next",
    val searchAreaMm: Double = 20.0,
    val stickerText: String = "suggest",
    // corner markers (labels on the panel corners)
    val markerSizeMm: Double = 30.0,
    val markerMarginMm: Double = 5.0,
    val markerIds: List<Int> = listOf(0, 1, 2, 3),
    // panel identification and dimensions
    val idMethods: List<String> = listOf("qr", "serial", "manual"),
    val qrFields: List<String> = listOf("panelId", "partNumber", "length", "width"),
    val qrSeparator: String = ";",
    val panelTypes: List<PanelType> = listOf(
        PanelType("SAMPLE-600x400", "Sample panel 600 × 400", 600.0, 400.0, 4, 6),
        PanelType("SAMPLE-3000x1800", "Sample curved panel 3000 × 1800", 3000.0, 1800.0, 6, 10),
    ),
    val dimsSources: List<String> = listOf("qr", "type", "measured"),
    val dimsToleranceMm: Double = 5.0,
    val defaultRows: Int = 4,
    val defaultCols: Int = 6,
    // photos
    val lightDirections: List<String> = listOf("Light from the left", "Light from the top"),
    val closeUpRequired: Boolean = true,
    val workImageMaxPx: Int = 4000,
    val camera: CameraPreset = CameraPreset(),
    // defects
    val defectTypes: List<DefectType> = listOf(
        DefectType("S", "Scratch"), DefectType("D", "Dent"), DefectType("C", "Chip"),
        DefectType("R", "Resin issue"), DefectType("O", "Other"),
    ),
    val severityMax: Int = 3,
    val smallestScratchWidthMm: Double = 0.2,
    val smallestScratchLengthMm: Double = 5.0,
    val surface: String = "Bare carbon, weave visible",
    // report and confirmation
    val reportTitle: String = "Panel inspection report",
    val reportPdf: Boolean = true,
    val reportCsv: Boolean = true,
    val signature: Boolean = false,
    val lockAfterConfirm: Boolean = true,
    // data
    val exportOriginals: Boolean = false,
    val settingsPin: String = "",
    val lastInspector: String = "",
) {
    fun vision() = VisionParams(
        stickerColor = HsvRange(stickerColor.hMin, stickerColor.hMax, stickerColor.sMin, stickerColor.vMin),
        stickerDiameterMm = stickerDiameterMm,
        stickerTolerance = stickerTolerancePct / 100,
        markerSizeMm = markerSizeMm,
        markerMarginMm = markerMarginMm,
        markerIds = markerIds,
    )

    fun map(): MarkerMap? = markerMaps.firstOrNull { it.name == activeMap } ?: markerMaps.firstOrNull()
    fun defectName(code: String?) = defectTypes.firstOrNull { it.code == code }?.name ?: (code ?: "")

    companion object {
        val SURFACES = listOf("Bare carbon, weave visible", "Smooth resin", "Painted")
        val LOCATING = listOf(
            "corners" to "4 corner labels on the panel (easiest)",
            "map" to "Marker map on the plate, tool or panel",
            "manual" to "No markers: the inspector picks the zone",
        )
        val PLACEMENT = listOf("next" to "Next to the defect", "on" to "On the defect", "circle" to "Circle drawn round the defect")
        val STICKER_TEXT = listOf("suggest" to "Inspector types it, the app suggests", "type" to "Inspector types it", "off" to "Not recorded")
        val CAMERA_MODES = listOf("auto" to "Automatic", "lock" to "Lock after aiming", "manual" to "Manual (ISO, shutter, focus)")

        /** Sample: markers every 500 mm along both long edges of a tool, 50 mm outside the panel edges. */
        fun sampleToolMap(): MarkerMap = MarkerMap(
            name = "Sample tool 3000 × 1800", kind = "tool", markerSizeMm = 50.0, panelX = 0.0, panelY = 60.0,
            markers = (0..6).flatMap { i ->
                listOf(MapMarkerDef(10 + i, i * 500.0, 25.0), MapMarkerDef(30 + i, i * 500.0, 60.0 + 1800 + 35))
            },
        )

        /** Configuration presets: the inspector starts from one, then changes any setting. */
        val PRESETS = listOf(
            "Easiest: corner labels, one photo" to { s: AppSettings -> s.copy(locating = "corners", closeUpRequired = true) },
            "Large or curved panel on a tool" to { s: AppSettings -> s.copy(locating = "map", markerSizeMm = 50.0) },
            "No markers: zones by hand" to { s: AppSettings -> s.copy(locating = "manual") },
            "Quick check: no close-ups" to { s: AppSettings -> s.copy(closeUpRequired = false) },
        )
    }
}

/** One overview photo and what was found in it (markers in pixels of the work image). */
@Serializable
data class Overview(
    val photo: String,
    val original: String,
    val width: Int,
    val height: Int,
    val locating: String,
    val imageToPanel: List<Double>? = null,
    val markers: List<SeenMarker> = emptyList(),
    val messages: List<String> = emptyList(),
    val takenAt: String = "",
)

@Serializable
data class SeenMarker(val id: Int, val corners: List<Double>)

@Serializable
data class CloseUp(
    val light: String,
    val photo: String,
    val original: String,
    val width: Int,
    val height: Int,
    val mmPerPx: Double? = null,
)

/** One defect: a sticker found by the app, or one added by the inspector; nx, ny: from 0 to 1 on its overview photo. */
@Serializable
data class Defect(
    val no: Int,
    val source: String = "detected",
    val status: String = "pending",
    val photo: Int = 0,
    val nx: Double = 0.5,
    val ny: Double = 0.5,
    val nr: Double = 0.01,
    val xMm: Double? = null,
    val yMm: Double? = null,
    val quality: String = "none",
    val zone: String? = null,
    val diameterMm: Double? = null,
    val typeCode: String? = null,
    val severity: Int? = null,
    val text: String = "",
    val textSuggested: String = "",
    val notes: String = "",
    val closeUps: List<CloseUp> = emptyList(),
    val outline: List<List<Double>> = emptyList(),
    val outlinePhoto: Int = 0,
    val lengthMm: Double? = null,
    val widthMm: Double? = null,
    val areaMm2: Double? = null,
)

/** One inspection revision. Status: draft, confirmed, or superseded (a newer revision exists). */
@Serializable
data class Inspection(
    val id: Long = 0,
    val rootId: Long = 0,
    val revision: Int = 1,
    val status: String = "draft",
    val panelId: String,
    val serial: String = "",
    val partNumber: String = "",
    val panelName: String = "",
    val idSource: String = "manual",
    val lengthMm: Double? = null,
    val widthMm: Double? = null,
    val dimsSource: String = "",
    val measuredLengthMm: Double? = null,
    val measuredWidthMm: Double? = null,
    val measuredUncMm: Double? = null,
    val rows: Int = 4,
    val cols: Int = 6,
    val locating: String = "corners",
    val mapName: String? = null,
    val inspector: String,
    val createdAt: String,
    val confirmedAt: String? = null,
    val confirmedBy: String? = null,
    val signature: String? = null,
    val overviews: List<Overview> = emptyList(),
    val defects: List<Defect> = emptyList(),
    val settings: AppSettings = AppSettings(),
) {
    /** A confirmed revision is locked (when the setting says so); a superseded one always. */
    val locked get() = status == "superseded" || (status == "confirmed" && settings.lockAfterConfirm)
    val open get() = defects.count { it.status == "pending" }
    val confirmedDefects get() = defects.filter { it.status == "confirmed" }
    fun missingCloseUps() = if (!settings.closeUpRequired || settings.lightDirections.isEmpty()) 0 else
        confirmedDefects.count { it.closeUps.size < settings.lightDirections.size }
    fun missingZones() = confirmedDefects.count { it.zone == null }
    fun readyToConfirm() = overviews.isNotEmpty() && open == 0 && missingCloseUps() == 0 && missingZones() == 0
    fun blockers(): List<String> = buildList {
        if (overviews.isEmpty()) add("Take an overview photo")
        if (open > 0) add("$open defect(s) not reviewed")
        if (missingCloseUps() > 0) add("${missingCloseUps()} confirmed defect(s) without all close-ups")
        if (missingZones() > 0) add("${missingZones()} confirmed defect(s) without a zone")
    }
}
