package panelinspect.app

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import androidx.exifinterface.media.ExifInterface
import org.opencv.android.Utils
import org.opencv.core.Mat
import org.opencv.imgproc.Imgproc
import java.io.File
import java.io.FileOutputStream

/** Photo files: the original from the camera, and an upright "work" copy no larger than the setting, used everywhere. */
object Images {
    fun decodeUpright(file: File, maxPx: Int): Bitmap {
        val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.path, o)
        var sample = 1
        while (maxOf(o.outWidth, o.outHeight) / (sample * 2) >= maxPx) sample *= 2
        val bmp = BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply { inSampleSize = sample })
            ?: error("Can't read ${file.name}")
        val rot = when (ExifInterface(file.path).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
            ExifInterface.ORIENTATION_ROTATE_90 -> 90f
            ExifInterface.ORIENTATION_ROTATE_180 -> 180f
            ExifInterface.ORIENTATION_ROTATE_270 -> 270f
            else -> 0f
        }
        val scale = minOf(1f, maxPx.toFloat() / maxOf(bmp.width, bmp.height))
        if (rot == 0f && scale == 1f) return bmp
        val m = Matrix().apply { postRotate(rot); postScale(scale, scale) }
        return Bitmap.createBitmap(bmp, 0, 0, bmp.width, bmp.height, m, true).also { if (it !== bmp) bmp.recycle() }
    }

    fun save(bmp: Bitmap, file: File, quality: Int = 92) {
        file.parentFile?.mkdirs()
        FileOutputStream(file).use { bmp.compress(Bitmap.CompressFormat.JPEG, quality, it) }
    }

    fun load(file: File): Bitmap? = BitmapFactory.decodeFile(file.path)

    fun toBgr(bmp: Bitmap): Mat {
        val rgba = Mat()
        Utils.bitmapToMat(if (bmp.config == Bitmap.Config.ARGB_8888) bmp else bmp.copy(Bitmap.Config.ARGB_8888, false), rgba)
        val bgr = Mat()
        Imgproc.cvtColor(rgba, bgr, Imgproc.COLOR_RGBA2BGR)
        rgba.release()
        return bgr
    }

    /** A smaller copy for live analysis. */
    fun scaled(bmp: Bitmap, maxPx: Int): Bitmap {
        val s = maxPx.toFloat() / maxOf(bmp.width, bmp.height)
        return if (s >= 1f) bmp else Bitmap.createScaledBitmap(bmp, (bmp.width * s).toInt(), (bmp.height * s).toInt(), true)
    }

    fun rotate(bmp: Bitmap, degrees: Int): Bitmap =
        if (degrees == 0) bmp else Bitmap.createBitmap(bmp, 0, 0, bmp.width, bmp.height, Matrix().apply { postRotate(degrees.toFloat()) }, true)

    /** HSV (OpenCV units) of the median of a small square around a point of the photo. */
    fun sampleHsv(bmp: Bitmap, x: Int, y: Int, r: Int = 6): Triple<Int, Int, Int> {
        val hs = ArrayList<Int>(); val ss = ArrayList<Int>(); val vs = ArrayList<Int>()
        val hsv = FloatArray(3)
        for (yy in (y - r).coerceAtLeast(0)..(y + r).coerceAtMost(bmp.height - 1))
            for (xx in (x - r).coerceAtLeast(0)..(x + r).coerceAtMost(bmp.width - 1)) {
                android.graphics.Color.colorToHSV(bmp.getPixel(xx, yy), hsv)
                hs += (hsv[0] / 2).toInt(); ss += (hsv[1] * 255).toInt(); vs += (hsv[2] * 255).toInt()
            }
        fun med(l: List<Int>) = l.sorted()[l.size / 2]
        return Triple(med(hs), med(ss), med(vs))
    }
}
