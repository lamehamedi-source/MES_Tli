package panelinspect.app

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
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
            "D9 · Defect types and severity", "D10 · Report and confirmation", "D11 · Data and access")) {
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
}
