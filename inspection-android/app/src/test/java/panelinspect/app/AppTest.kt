package panelinspect.app

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.onAllNodesWithText
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import panelinspect.vision.PanelSurface
import panelinspect.vision.Pose
import panelinspect.vision.ScanModel
import panelinspect.vision.Sticker3
import panelinspect.vision.V3

/** The app's data, rules and screens on a simulated Android (no camera: inspections are prepared in the store). */
@RunWith(AndroidJUnit4::class)
class AppTest {
    @get:Rule val ui = createComposeRule()
    private val ctx get() = ApplicationProvider.getApplicationContext<android.content.Context>()

    private fun sample(state: AppState, s: AppSettings = state.settings) = state.save(Inspection(
        panelId = "P-001", serial = "SN-42", partNumber = "SAMPLE-600x400", lengthMm = 600.0, widthMm = 400.0, dimsSource = "type",
        inspector = "Alex", createdAt = nowText(), settings = s,
        overviews = listOf(Overview("none.jpg", "none.jpg", 400, 300, "corners")),
        defects = listOf(
            Defect(no = 1, nx = 0.2, ny = 0.3, xMm = 120.0, yMm = 90.0, zone = "A2", quality = "exact", diameterMm = 20.1),
            Defect(no = 2, nx = 0.6, ny = 0.7, xMm = 400.0, yMm = 300.0, zone = "D5", quality = "exact"),
        ),
    ))

    @Test
    fun settingsRoundTripAndOldFilesStillLoad() {
        val store = SettingsStore(ctx)
        val s = AppSettings(stickerDiameterMm = 25.0, locating = "map", lightDirections = listOf("Left"))
        val back = store.import(store.export(s))
        assertEquals(s, back)
        // a file from an older version, with fewer fields, gets the defaults for the rest
        val old = store.import("""{"stickerDiameterMm": 18.0, "unknownField": 1}""")
        assertEquals(18.0, old.stickerDiameterMm, 0.0)
        assertEquals("corners", old.locating)
        // presets
        val p = AppSettings.PRESETS.first { it.first.startsWith("Large") }.second(AppSettings())
        assertEquals("map", p.locating)
        assertEquals(50.0, p.markerSizeMm, 0.0)
    }

    @Test
    fun confirmedRevisionIsLockedAndNewRevisionCopiesIt() {
        val state = AppState(ctx)
        val i = sample(state)
        assertFalse(i.readyToConfirm())
        assertTrue(i.blockers().any { it.contains("not reviewed") })
        val s = i.settings.copy(closeUpRequired = false)
        val done = state.save(i.copy(settings = s, defects = i.defects.map { it.copy(status = "confirmed", typeCode = "S") }))
        assertTrue(done.readyToConfirm())
        val conf = state.save(done.copy(status = "confirmed", confirmedBy = "Alex", confirmedAt = nowText()))
        assertTrue(conf.locked)
        try { state.save(conf.copy(defects = emptyList())); fail("a locked revision was changed") } catch (_: IllegalArgumentException) {}
        val next = state.store.newRevision(conf)
        assertEquals(2, next.revision)
        assertEquals(conf.rootId, next.rootId)
        assertEquals("draft", next.status)
        assertNull(next.confirmedBy)
        assertEquals("superseded", state.load(conf.id)!!.status)
        assertEquals(2, next.defects.size)
    }

    @Test
    fun csvHasOneRowPerDefect() {
        val state = AppState(ctx)
        val i = sample(state).let { it.copy(defects = it.defects.map { d -> d.copy(status = "confirmed", typeCode = "S", text = "S2, \"deep\"") }) }
        val lines = Report.csv(i).trim().lines()
        assertEquals(3, lines.size)
        assertTrue(lines[0].startsWith("panel_id,serial"))
        assertTrue(lines[1].contains("\"S2, \"\"deep\"\"\""))
        assertTrue(lines[1].contains(",120.0,90.0,"))
    }

    @Test
    fun qrPayloadIsSplitByTheSettings() {
        val s = AppSettings()
        assertEquals(mapOf("panelId" to "P-9", "partNumber" to "SAMPLE-600x400", "length" to "600", "width" to "400"),
            Work.parseQr("P-9;SAMPLE-600x400;600;400", s))
        assertEquals(mapOf("panelId" to "JUST-AN-ID"), Work.parseQr("JUST-AN-ID", s))
    }

    @Test
    fun zoneByHandWhenThereIsNoPosition() {
        val i = Inspection(panelId = "x", inspector = "y", createdAt = "", rows = 4, cols = 6, lengthMm = 600.0, widthMm = 400.0)
        assertEquals(Pair(1.5 / 6, 2.5 / 4), zoneCentre("C2", i))
        val noZone = i.copy(overviews = listOf(Overview("a", "a", 1, 1, "manual")), defects = listOf(Defect(no = 1, status = "confirmed", typeCode = "S")),
            settings = AppSettings(closeUpRequired = false))
        assertFalse(noZone.readyToConfirm())
        assertTrue(noZone.blockers().any { it.contains("without a zone") })
    }

    @Test
    fun reviewAndConfirmThroughTheScreens() {
        val state = AppState(ctx)
        state.updateSettings(AppSettings(closeUpRequired = false, reportPdf = false))
        val i = sample(state)
        ui.setContent { App(state) }
        ui.onNodeWithText("New inspection").assertIsDisplayed()
        ui.onNodeWithText("P-001  ·  rev 1").performClick()
        ui.onNodeWithText("Panel P-001").assertIsDisplayed()
        ui.onNodeWithText("2 found · 2 to review · 0 confirmed", substring = true).performScrollTo().assertIsDisplayed()

        // defect 1: confirm needs a type
        ui.onNodeWithText("Zone A2 · type not set", substring = true).performScrollTo().performClick()
        ui.onNodeWithText("Defect 1").assertIsDisplayed()
        ui.onNodeWithText("Confirm defect").performScrollTo().assertIsNotEnabled()
        ui.onNodeWithText("S — Scratch").performScrollTo().performClick()
        ui.onNodeWithText("Text").performScrollTo().performTextReplacement("S2")
        ui.onNodeWithText("Confirm defect").performScrollTo().assertIsEnabled().performClick()
        // defect 2: not a defect
        ui.onNodeWithText("Zone D5 · type not set", substring = true).performScrollTo().performClick()
        ui.onNodeWithText("Not a defect").performScrollTo().performClick()
        ui.onNodeWithText("2 found · 0 to review · 1 confirmed", substring = true).performScrollTo().assertIsDisplayed()

        // report and confirmation
        ui.onNodeWithText("Report and confirmation").performScrollTo().performClick()
        ui.onNodeWithText("Confirm the report").performScrollTo().assertIsEnabled().performClick()
        ui.waitUntil(10_000) { state.load(i.id)!!.status == "confirmed" }
        val saved = state.load(i.id)!!
        assertEquals("Alex", saved.confirmedBy)
        assertEquals("S2", saved.defects.first { it.no == 1 }.text)
        assertEquals("rejected", saved.defects.first { it.no == 2 }.status)
        ui.onNodeWithText("Confirmed by Alex", substring = true).assertIsDisplayed()
        ui.onNodeWithText("New revision 2").performScrollTo().assertIsDisplayed()
    }

    @Test
    fun settingsScreenShowsEveryDecisionAndAppliesPresets() {
        val state = AppState(ctx)
        ui.setContent { App(state) }
        ui.onNodeWithText("Settings").performClick()
        for (d in listOf("D1 · Locating the stickers", "D2 · Defect stickers", "D3 · Text or sign on the sticker", "D4 · Corner labels",
            "D5 · Panel identification", "D6 · Panel types and size", "D7 · Photos and light", "D8 · Camera",
            "D9 · Defect types and severity", "D10 · Report and confirmation", "D11 · Data and access", "D12 · 3D scan")) {
            ui.onNodeWithText(d).performScrollTo().assertIsDisplayed()
        }
        ui.onNodeWithText("Large or curved panel on a tool").performScrollTo().performClick()
        assertEquals("map", state.settings.locating)
        ui.onNodeWithText("Sticker diameter (mm)").performScrollTo().performTextReplacement("25")
        assertEquals(25.0, state.settings.stickerDiameterMm, 0.0)
        ui.onNodeWithText("Generate and select it").performScrollTo().performClick()
        assertTrue(state.settings.map()!!.markers.isNotEmpty())
        assertEquals(1, ui.onAllNodesWithText("Delete this map").fetchSemanticsNodes().size)
    }

    @Test
    fun settingsPinProtectsTheSettings() {
        val state = AppState(ctx)
        state.updateSettings(AppSettings(settingsPin = "1234"))
        ui.setContent { App(state) }
        ui.onNodeWithText("Settings").performClick()
        ui.onNodeWithText("Settings PIN").performTextReplacement("0000")
        ui.onNodeWithText("Open").performClick()
        assertEquals(0, ui.onAllNodesWithText("D1 · Locating the stickers").fetchSemanticsNodes().size)
        ui.onNodeWithText("Settings PIN").performTextReplacement("1234")
        ui.onNodeWithText("Open").performClick()
        ui.onNodeWithText("D1 · Locating the stickers").performScrollTo().assertIsDisplayed()
    }

    /** A finished 3D scan of a curved panel: cylinder of radius 500 mm round an axis 383 mm below, 800 mm long. */
    private fun scanModel(): ScanModel {
        val surface = PanelSurface(axisY = 383.0, axisZ = -321.0, gx0 = -50.0, gx1 = 850.0, gt0 = -1.0, gt1 = 1.0, nx = 4, nt = 4,
            r = List(16) { 500.0 }, x0 = 0.0, x1 = 800.0, t0 = -0.8727, t1 = 0.8727, startAtT0 = true)
        val p = surface.point(150.0, -0.8727 + 200.0 / 500)
        val s = surface.surfaceMm(150.0, -0.8727 + 200.0 / 500)
        return ScanModel(1600, 1200, 1375.0, listOf(Pose.of(doubleArrayOf(1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0), V3(0.0, 0.0, 1500.0))),
            mapOf(0 to listOf(V3(5.0, 0.0, 0.0), V3(55.0, 0.0, 0.0), V3(55.0, 50.0, 0.0), V3(5.0, 50.0, 0.0))), listOf(p), surface, 0.5,
            listOf(Sticker3(p, s.x, s.y, surface.zone(150.0, -0.8727 + 200.0 / 500, 4, 6), 20.0, 3, "exact", 0, 800.0, 600.0, 14.0)),
            listOf("Photos placed: 1 of 1"))
    }

    @Test
    fun scanSettingsPresetAndMarkerNumbers() {
        assertEquals((0..19).toSet(), AppSettings.parseIds("0-19"))
        assertEquals(setOf(20, 21, 22, 40), AppSettings.parseIds("20-22, 40, 99"))
        val p = AppSettings.PRESETS.first { it.first.startsWith("3D scan") }.second(AppSettings())
        assertEquals("scan3d", p.locating)
        val sp = p.scanParams()
        assertEquals(50.0, sp.markerSizeMm, 0.0)
        assertTrue(0 in sp.boundaryIds && 20 in sp.toolIds && 20 !in sp.boundaryIds)
    }

    @Test
    fun scanIsStoredAndItsStickersBecomeDefectsWithA3dTable() {
        val state = AppState(ctx)
        state.updateSettings(state.settings.copy(locating = "scan3d"))
        val base = state.save(Inspection(panelId = "P-3D", inspector = "Alex", createdAt = nowText(), locating = "scan3d", settings = state.settings,
            scanShots = listOf(ScanShot("scan-1.jpg", "scan-1.jpg", 1600, 1200, listOf(0)))))
        assertTrue(base.blockers().any { it.contains("3D scan") })
        val i = state.save(Work.applyScan(base, scanModel()))
        val back = state.load(i.id)!!
        assertTrue(back.scanned)
        assertEquals(800.0, back.lengthMm!!, 1.0)
        assertEquals(872.7, back.widthMm!!, 1.0)
        assertEquals(1, back.defects.size)
        val d = back.defects[0]
        assertEquals("scan", d.source)
        assertTrue(d.scanPhoto)
        assertEquals("A2", d.zone)
        assertEquals(150.0, d.xMm!!, 0.5)
        assertEquals(200.0, d.yMm!!, 0.5)
        assertTrue(d.x3 != null && d.z3 != null)
        assertEquals("150.0", Report.cell3d(back, d, "along"))
        assertTrue(Report.csv(back).lines()[0].endsWith("x3_mm,y3_mm,z3_mm"))
        // no overview photo is needed once scanned
        assertFalse(back.blockers().any { it.contains("overview") || it.contains("3D scan") })

        ui.setContent { App(state) }
        ui.runOnIdle { state.go(Screen.Inspect(back.id)) }
        ui.onNodeWithText("1 · 3D scan").performScrollTo().assertIsDisplayed()
        ui.onNodeWithText("3D positions").performScrollTo().assertIsDisplayed()
        ui.onNodeWithTag("table3d").performScrollTo()
        ui.onNodeWithText("Zone").assertIsDisplayed()
        ui.onNodeWithText("Type").assertIsDisplayed()
        assertEquals(0, ui.onAllNodesWithText("Open defect 1").fetchSemanticsNodes().size)
        ui.onAllNodesWithText("A2")[0].performClick()
        ui.onNodeWithText("Open defect 1").performScrollTo().assertIsDisplayed().performClick()
        ui.onNodeWithText("Confirm defect").performScrollTo().assertIsDisplayed()
    }

    @Test
    fun view3dProjection() {
        val c = V3(400.0, 0.0, 100.0)
        val o = Orbit3d(c, 900.0, -2.0f, 0.7f, 1f, 4f / 3f)
        val mid = o.project(c, 400f, 300f)!!
        assertEquals(200f, mid.x, 0.5f); assertEquals(150f, mid.y, 0.5f)
        // up on the screen is up in the panel frame; the viewer sees the top of the panel
        assertTrue(o.project(c + V3(0.0, 0.0, 100.0), 400f, 300f)!!.y < mid.y)
        assertTrue(o.facing(c, V3(0.0, 0.0, 1.0)))
        assertFalse(o.facing(c, V3(0.0, 0.0, -1.0)))
    }
}
