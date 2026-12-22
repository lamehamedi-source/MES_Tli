package panelinspect.app

import android.annotation.SuppressLint
import android.content.Context
import android.content.res.Configuration
import android.graphics.Bitmap
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraMetadata
import android.hardware.camera2.CaptureRequest
import android.util.Range
import android.util.Size
import androidx.annotation.OptIn
import androidx.camera.camera2.interop.Camera2CameraControl
import androidx.camera.camera2.interop.Camera2CameraInfo
import androidx.camera.camera2.interop.CaptureRequestOptions
import androidx.camera.camera2.interop.ExperimentalCamera2Interop
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.FocusMeteringAction
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageCapture
import androidx.camera.core.ImageCaptureException
import androidx.camera.core.Preview
import androidx.camera.core.resolutionselector.AspectRatioStrategy
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LocalLifecycleOwner
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/** What the device's camera allows, for the camera settings. */
data class CameraAbilities(
    val manualSensor: Boolean,
    val iso: Range<Int>?,
    val exposureNs: Range<Long>?,
    val minFocusDiopters: Float,
    val hardwareLevel: String,
)

/** The camera of one screen: preview, live analysis frames, full-resolution photos, and the focus/exposure controls. */
class CameraHandle {
    var camera: Camera? = null
    var imageCapture: ImageCapture? = null
    var abilities: CameraAbilities? = null

    fun takePhoto(ctx: Context, file: File, done: (Result<File>) -> Unit) {
        val ic = imageCapture ?: return done(Result.failure(IllegalStateException("Camera not ready")))
        file.parentFile?.mkdirs()
        ic.takePicture(ImageCapture.OutputFileOptions.Builder(file).build(), ContextCompat.getMainExecutor(ctx),
            object : ImageCapture.OnImageSavedCallback {
                override fun onImageSaved(r: ImageCapture.OutputFileResults) = done(Result.success(file))
                override fun onError(e: ImageCaptureException) = done(Result.failure(e))
            })
    }

    /** Applies a preset. "lock": aims at the centre, then locks focus, exposure and white balance. */
    @OptIn(ExperimentalCamera2Interop::class)
    fun apply(p: CameraPreset, previewView: PreviewView?) {
        val cam = camera ?: return
        val c2 = Camera2CameraControl.from(cam.cameraControl)
        val b = CaptureRequestOptions.Builder()
        when (p.mode) {
            "manual" -> if (abilities?.manualSensor == true) {
                val a = abilities!!
                val iso = a.iso?.clamp(p.iso) ?: p.iso
                val ns = (p.exposureMs * 1_000_000).toLong().let { a.exposureNs?.clamp(it) ?: it }
                b.setCaptureRequestOption(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_OFF)
                b.setCaptureRequestOption(CaptureRequest.SENSOR_SENSITIVITY, iso)
                b.setCaptureRequestOption(CaptureRequest.SENSOR_EXPOSURE_TIME, ns)
                b.setCaptureRequestOption(CaptureRequest.CONTROL_AWB_LOCK, true)
                if (p.manualFocus && a.minFocusDiopters > 0f) {
                    b.setCaptureRequestOption(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_OFF)
                    b.setCaptureRequestOption(CaptureRequest.LENS_FOCUS_DISTANCE, p.focusDiopters.coerceIn(0f, a.minFocusDiopters))
                }
            }
            "lock" -> {
                b.setCaptureRequestOption(CaptureRequest.CONTROL_AE_LOCK, false)
                b.setCaptureRequestOption(CaptureRequest.CONTROL_AWB_LOCK, false)
            }
            else -> {}
        }
        c2.setCaptureRequestOptions(b.build())
        if (p.mode == "lock" && previewView != null) {
            val point = previewView.meteringPointFactory.createPoint(previewView.width / 2f, previewView.height / 2f)
            val action = FocusMeteringAction.Builder(point).disableAutoCancel().build()
            cam.cameraControl.startFocusAndMetering(action).addListener({
                c2.addCaptureRequestOptions(CaptureRequestOptions.Builder()
                    .setCaptureRequestOption(CaptureRequest.CONTROL_AE_LOCK, true)
                    .setCaptureRequestOption(CaptureRequest.CONTROL_AWB_LOCK, true).build())
            }, ContextCompat.getMainExecutor(previewView.context))
        } else if (p.mode == "auto") {
            cam.cameraControl.cancelFocusAndMetering()
        }
    }

    @OptIn(ExperimentalCamera2Interop::class)
    internal fun readAbilities(cam: Camera) {
        val info = Camera2CameraInfo.from(cam.cameraInfo)
        val caps = info.getCameraCharacteristic(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES) ?: IntArray(0)
        val level = when (info.getCameraCharacteristic(CameraCharacteristics.INFO_SUPPORTED_HARDWARE_LEVEL)) {
            CameraMetadata.INFO_SUPPORTED_HARDWARE_LEVEL_LEGACY -> "legacy"
            CameraMetadata.INFO_SUPPORTED_HARDWARE_LEVEL_LIMITED -> "limited"
            CameraMetadata.INFO_SUPPORTED_HARDWARE_LEVEL_FULL -> "full"
            CameraMetadata.INFO_SUPPORTED_HARDWARE_LEVEL_3 -> "level 3"
            else -> "other"
        }
        abilities = CameraAbilities(
            manualSensor = caps.contains(CameraMetadata.REQUEST_AVAILABLE_CAPABILITIES_MANUAL_SENSOR),
            iso = info.getCameraCharacteristic(CameraCharacteristics.SENSOR_INFO_SENSITIVITY_RANGE),
            exposureNs = info.getCameraCharacteristic(CameraCharacteristics.SENSOR_INFO_EXPOSURE_TIME_RANGE),
            minFocusDiopters = info.getCameraCharacteristic(CameraCharacteristics.LENS_INFO_MINIMUM_FOCUS_DISTANCE) ?: 0f,
            hardwareLevel = level,
        )
    }
}

/**
 * Camera preview at 4:3 (the same field of view as the analysis frames and the photos, so overlays line up).
 * [analyze] gets upright frames about 1280 px wide on a background thread, one at a time.
 */
@SuppressLint("RestrictedApi")
@Composable
fun CameraPreview(
    handle: CameraHandle,
    preset: CameraPreset,
    analyze: ((Bitmap) -> Unit)?,
    modifier: Modifier = Modifier,
    overlay: @Composable () -> Unit = {},
) {
    val ctx = LocalContext.current
    val owner = LocalLifecycleOwner.current
    // the camera is bound again when the device turns, so photos and frames follow the screen
    val landscape = LocalConfiguration.current.orientation == Configuration.ORIENTATION_LANDSCAPE
    val ratio = if (landscape) 4f / 3f else 3f / 4f
    val previewView = remember { PreviewView(ctx).apply { scaleType = PreviewView.ScaleType.FIT_CENTER } }
    val executor = remember { Executors.newSingleThreadExecutor() }
    DisposableEffect(owner, landscape) {
        val future = ProcessCameraProvider.getInstance(ctx)
        val busy = AtomicBoolean(false)
        future.addListener({
            val provider = future.get()
            val rot = previewView.display?.rotation ?: android.view.Surface.ROTATION_0
            val sel = ResolutionSelector.Builder().setAspectRatioStrategy(AspectRatioStrategy.RATIO_4_3_FALLBACK_AUTO_STRATEGY)
            val preview = Preview.Builder().setResolutionSelector(sel.build()).setTargetRotation(rot).build().also { it.surfaceProvider = previewView.surfaceProvider }
            val capture = ImageCapture.Builder()
                .setCaptureMode(ImageCapture.CAPTURE_MODE_MAXIMIZE_QUALITY)
                .setTargetRotation(rot)
                .setResolutionSelector(ResolutionSelector.Builder()
                    .setAspectRatioStrategy(AspectRatioStrategy.RATIO_4_3_FALLBACK_AUTO_STRATEGY)
                    .setResolutionStrategy(ResolutionStrategy.HIGHEST_AVAILABLE_STRATEGY)
                    .setAllowedResolutionMode(ResolutionSelector.PREFER_HIGHER_RESOLUTION_OVER_CAPTURE_RATE)
                    .build())
                .build()
            val useCases = mutableListOf(preview, capture)
            if (analyze != null) {
                val analysis = ImageAnalysis.Builder()
                    .setResolutionSelector(ResolutionSelector.Builder()
                        .setAspectRatioStrategy(AspectRatioStrategy.RATIO_4_3_FALLBACK_AUTO_STRATEGY)
                        .setResolutionStrategy(ResolutionStrategy(Size(1280, 960), ResolutionStrategy.FALLBACK_RULE_CLOSEST_LOWER_THEN_HIGHER))
                        .build())
                    .setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_RGBA_8888)
                    .setTargetRotation(rot)
                    .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                    .build()
                analysis.setAnalyzer(executor) { img ->
                    if (busy.compareAndSet(false, true)) {
                        try {
                            val bmp = Images.rotate(img.toBitmap(), img.imageInfo.rotationDegrees)
                            analyze(bmp)
                        } catch (_: Throwable) {
                        } finally { busy.set(false) }
                    }
                    img.close()
                }
                useCases += analysis
            }
            provider.unbindAll()
            val cam = provider.bindToLifecycle(owner, CameraSelector.DEFAULT_BACK_CAMERA, *useCases.toTypedArray())
            handle.camera = cam
            handle.imageCapture = capture
            handle.readAbilities(cam)
            previewView.postDelayed({ handle.apply(preset, previewView) }, 600)
        }, ContextCompat.getMainExecutor(ctx))
        onDispose {
            runCatching { future.get(1, TimeUnit.SECONDS).unbindAll() }
            handle.camera = null
            handle.imageCapture = null
        }
    }
    DisposableEffect(Unit) { onDispose { executor.shutdown() } }
    Box(modifier.fillMaxWidth().aspectRatio(ratio)) {
        AndroidView({ previewView }, Modifier.fillMaxWidth().aspectRatio(ratio))
        overlay()
    }
    // re-apply when the preset changes
    DisposableEffect(preset) { handle.apply(preset, previewView); onDispose {} }
}
