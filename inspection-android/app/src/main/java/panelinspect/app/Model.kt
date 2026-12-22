package panelinspect.app

import kotlinx.serialization.Serializable
import panelinspect.vision.HsvRange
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

/** Camera: "auto", "lock" (focus, exposure and white balance locked after aiming) or "manual". */
@Serializable
data class CameraPreset(
    val mode: String = "lock",
    val iso: Int = 200,
    val exposureMs: Double = 10.0,
    val manualFocus: Boolean = false,
    val focusDiopters: Float = 5f,
)

/** Every setting of the app, with its default. Exported and imported as a JSON file. */
@Serializable
data class AppSettings(
    val stickerColor: StickerColor = StickerColor(),
    val stickerDiameterMm: Double = 20.0,
    val stickerTolerancePct: Double = 20.0,
    val searchAreaMm: Double = 20.0,
    val markerSizeMm: Double = 30.0,
    val markerMarginMm: Double = 5.0,
    val markerIds: List<Int> = listOf(0, 1, 2, 3),
    val idMethods: List<String> = listOf("qr", "serial", "manual"),
    val qrFields: List<String> = listOf("panelId", "partNumber", "length", "width"),
    val qrSeparator: String = ";",
    val panelTypes: List<PanelType> = listOf(PanelType("SAMPLE-600x400", "Sample panel 600 × 400", 600.0, 400.0, 4, 6)),
    val dimsSources: List<String> = listOf("qr", "type", "measured"),
    val dimsToleranceMm: Double = 5.0,
    val defaultRows: Int = 4,
    val defaultCols: Int = 6,
    val lightDirections: List<String> = listOf("Light from the left", "Light from the top"),
    val closeUpRequired: Boolean = true,
    val defectTypes: List<DefectType> = listOf(
        DefectType("S", "Scratch"), DefectType("D", "Dent"), DefectType("C", "Chip"),
        DefectType("R", "Resin issue"), DefectType("O", "Other"),
    ),
    val severityMax: Int = 3,
    val reportTitle: String = "Panel inspection report",
    val lockAfterConfirm: Boolean = true,
    val smallestScratchWidthMm: Double = 0.2,
    val smallestScratchLengthMm: Double = 5.0,
    val surface: String = "Bare carbon, weave visible",
    val workImageMaxPx: Int = 4000,
    val camera: CameraPreset = CameraPreset(),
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

    fun defectName(code: String?) = defectTypes.firstOrNull { it.code == code }?.name ?: (code ?: "")

    companion object {
        val SURFACES = listOf("Bare carbon, weave visible", "Smooth resin", "Painted")
    }
}

@Serializable
data class Overview(
    val photo: String,
    val original: String,
    val width: Int,
    val height: Int,
    val panelToImage: List<Double>? = null,
    val imageToPanel: List<Double>? = null,
    val markersFound: Int = 0,
    val messages: List<String> = emptyList(),
)

@Serializable
data class CloseUp(
    val light: String,
    val photo: String,
    val original: String,
    val width: Int,
    val height: Int,
    val mmPerPx: Double? = null,
)

/** One defect: a sticker found by the app, or one added by the inspector. Positions: nx, ny from 0 to 1 on the overview. */
@Serializable
data class Defect(
    val no: Int,
    val source: String = "detected",
    val status: String = "pending",
    val nx: Double,
    val ny: Double,
    val nr: Double = 0.01,
    val xMm: Double? = null,
    val yMm: Double? = null,
    val zone: String? = null,
    val diameterMm: Double? = null,
    val typeCode: String? = null,
    val severity: Int? = null,
    val text: String = "",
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
    val inspector: String,
    val createdAt: String,
    val confirmedAt: String? = null,
    val confirmedBy: String? = null,
    val overview: Overview? = null,
    val defects: List<Defect> = emptyList(),
    val settings: AppSettings = AppSettings(),
) {
    val locked get() = status != "draft"
    val reviewed get() = defects.count { it.status != "pending" }
    val open get() = defects.count { it.status == "pending" }
    fun missingCloseUps() = if (!settings.closeUpRequired) 0 else
        defects.count { it.status == "confirmed" && it.closeUps.size < settings.lightDirections.size }
    fun readyToConfirm() = overview != null && open == 0 && missingCloseUps() == 0
}
