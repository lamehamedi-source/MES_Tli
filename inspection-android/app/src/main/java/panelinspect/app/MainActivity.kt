package panelinspect.app

import android.Manifest
import android.content.Context
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import org.opencv.android.OpenCVLoader

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        OpenCVLoader.initLocal()
        enableEdgeToEdge()
        setContent {
            val dark = isSystemInDarkTheme()
            val scheme = if (dark) darkColorScheme(primary = Color(0xFF6FD38C), primaryContainer = Color(0xFF1F3A27))
            else lightColorScheme(primary = Color(0xFF1E7A3C), primaryContainer = Color(0xFFDDEFE2))
            MaterialTheme(colorScheme = scheme) {
                Surface(Modifier.fillMaxSize()) { Box(Modifier.safeDrawingPadding()) { App() } }
            }
        }
    }
}

sealed interface Screen {
    data object Home : Screen
    data object NewInspection : Screen
    data class Inspect(val id: Long) : Screen
    data class OverviewCapture(val id: Long) : Screen
    data class ScanCapture(val id: Long) : Screen
    data class DefectEdit(val id: Long, val no: Int) : Screen
    data class CloseUpCapture(val id: Long, val no: Int, val light: Int) : Screen
    data class OutlineDraw(val id: Long, val no: Int, val photo: Int) : Screen
    data class ReportView(val id: Long) : Screen
    data object Settings : Screen
    data object Markers : Screen
}

/** App state: the stores, the settings, and the screen stack. */
class AppState(ctx: Context) {
    val store = InspectionStore(ctx.applicationContext)
    val settingsStore = SettingsStore(ctx.applicationContext)
    var settings by mutableStateOf(settingsStore.load())
        private set
    val stack = mutableStateListOf<Screen>(Screen.Home)
    val screen get() = stack.last()
    var version by mutableStateOf(0)

    fun go(s: Screen) { stack += s }
    fun back() { if (stack.size > 1) stack.removeAt(stack.lastIndex) }
    fun replace(s: Screen) { stack[stack.lastIndex] = s }
    fun home() { stack.clear(); stack += Screen.Home }
    fun updateSettings(s: AppSettings) { settings = s; settingsStore.save(s) }

    fun load(id: Long): Inspection? = store.get(id)
    fun save(i: Inspection): Inspection = store.save(i).also { version++ }
}

@Composable
fun App(given: AppState? = null) {
    val ctx = LocalContext.current
    val state = remember { given ?: AppState(ctx) }
    if (given == null) {
        val perm = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {}
        LaunchedEffect(Unit) { perm.launch(Manifest.permission.CAMERA) }
    }
    BackHandler(state.stack.size > 1) { state.back() }
    when (val s = state.screen) {
        Screen.Home -> HomeScreen(state)
        Screen.NewInspection -> NewInspectionScreen(state)
        is Screen.Inspect -> InspectScreen(state, s.id)
        is Screen.OverviewCapture -> OverviewCaptureScreen(state, s.id)
        is Screen.ScanCapture -> ScanCaptureScreen(state, s.id)
        is Screen.DefectEdit -> DefectScreen(state, s.id, s.no)
        is Screen.CloseUpCapture -> CloseUpCaptureScreen(state, s.id, s.no, s.light)
        is Screen.OutlineDraw -> OutlineScreen(state, s.id, s.no, s.photo)
        is Screen.ReportView -> ReportScreen(state, s.id)
        Screen.Settings -> SettingsScreen(state)
        Screen.Markers -> MarkersScreen(state)
    }
}
