package panelinspect.app

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.pdf.PdfDocument
import org.opencv.android.Utils
import org.opencv.core.Mat
import panelinspect.vision.MarkerDetector
import java.io.File
import java.io.FileOutputStream
import java.util.Locale
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

/** Report (PDF and CSV), the export zip, the training records and the printable markers. */
object Report {
    private const val PT_PER_MM = 72.0 / 25.4
    private fun f(v: Double?, d: Int = 1) = if (v == null) "" else String.format(Locale.ROOT, "%.${d}f", v)

    fun csv(i: Inspection): String {
        fun q(s: String?) = "\"" + (s ?: "").replace("\"", "\"\"") + "\""
        val head = listOf("panel_id", "serial", "part_number", "revision", "status", "inspector", "confirmed_at", "defect_no",
            "zone", "x_mm", "y_mm", "position_quality", "sticker_diameter_mm", "type_code", "type", "severity", "text",
            "length_mm", "width_mm", "area_mm2", "defect_status", "source", "close_ups", "notes", "x3_mm", "y3_mm", "z3_mm")
        val rows = i.defects.map { d ->
            listOf(q(i.panelId), q(i.serial), q(i.partNumber), i.revision.toString(), q(i.status), q(i.inspector), q(i.confirmedAt),
                d.no.toString(), q(d.zone), f(d.xMm), f(d.yMm), q(d.quality), f(d.diameterMm), q(d.typeCode),
                q(i.settings.defectName(d.typeCode)), d.severity?.toString() ?: "", q(d.text), f(d.lengthMm), f(d.widthMm),
                f(d.areaMm2), q(d.status), q(d.source), d.closeUps.size.toString(), q(d.notes), f(d.x3), f(d.y3), f(d.z3)).joinToString(",")
        }
        return (listOf(head.joinToString(",")) + rows).joinToString("\n") + "\n"
    }

    private class Pager(val doc: PdfDocument) {
        val w = 595; val h = 842; val m = 40f
        var page: PdfDocument.Page? = null
        var y = 0f
        var n = 0
        val canvas get() = page!!.canvas
        fun newPage() { page?.let { doc.finishPage(it) }; n++; page = doc.startPage(PdfDocument.PageInfo.Builder(w, h, n).create()); y = m }
        fun need(dy: Float) { if (page == null || y + dy > h - m) newPage() }
        fun finish() { page?.let { doc.finishPage(it) }; page = null }
    }

    private fun paint(size: Float, bold: Boolean = false, color: Int = Color.BLACK) = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        textSize = size; isFakeBoldText = bold; this.color = color
    }

    /** The report PDF: header, panel map, defect table, a block per defect with its photos, confirmation. */
    fun pdf(ctx: Context, store: InspectionStore, i: Inspection, out: File) {
        val doc = PdfDocument()
        val p = Pager(doc)
        p.newPage()
        val t = paint(18f, true)
        val b = paint(10f)
        val bb = paint(10f, true)
        fun line(text: String, pt: Paint = b, dy: Float = 14f) { p.need(dy); p.canvas.drawText(text, p.m, p.y + pt.textSize, pt); p.y += dy }
        line(i.settings.reportTitle, t, 26f)
        line("Panel ${i.panelId}   ·   revision ${i.revision}   ·   ${statusText(i)}", bb)
        line("Serial ${i.serial.ifBlank { "—" }}   Part number ${i.partNumber.ifBlank { "—" }}   ${i.panelName}")
        line("Size: ${f(i.lengthMm, 0)} × ${f(i.widthMm, 0)} mm (${i.dimsSource.ifBlank { "unknown" }})" +
            (if (i.measuredLengthMm != null) "   measured ${f(i.measuredLengthMm, 0)} × ${f(i.measuredWidthMm, 0)} mm" else ""))
        line("Locating: ${AppSettings.LOCATING.firstOrNull { it.first == i.locating }?.second ?: i.locating}" +
            (i.mapName?.let { "  ($it)" } ?: "") + "   ·   zones ${i.rows} × ${i.cols}")
        line("Inspector ${i.inspector}   ·   started ${i.createdAt}   ·   surface: ${i.settings.surface}")
        line("Lighting: ${i.settings.lightDirections.joinToString(", ").ifBlank { "no close-ups" }}   ·   camera: ${i.settings.camera.mode}")
        val conf = i.confirmedDefects
        line("Defects confirmed: ${conf.size}   rejected: ${i.defects.count { it.status == "rejected" }}   " +
            "result: ${if (conf.isEmpty()) "no defect" else "${conf.size} defect(s) recorded"}", bb, 20f)

        // panel map: the developed panel with its zone grid and the defects
        val lw = i.lengthMm; val ww = i.widthMm
        if (lw != null && ww != null && lw > 0 && ww > 0 && i.locating != "scan3d") {
            val mapW = (p.w - 2 * p.m)
            val mapH = (mapW * ww / lw).toFloat().coerceAtMost(300f)
            val sx = mapW / lw.toFloat(); val sy = mapH / ww.toFloat()
            p.need(mapH + 30)
            val x0 = p.m; val y0 = p.y + 12
            val grid = Paint().apply { color = Color.LTGRAY; style = Paint.Style.STROKE; strokeWidth = 0.6f }
            val frame = Paint().apply { color = Color.DKGRAY; style = Paint.Style.STROKE; strokeWidth = 1.2f }
            val small = paint(7f, color = Color.GRAY)
            for (c in 1 until i.cols) p.canvas.drawLine(x0 + mapW * c / i.cols, y0, x0 + mapW * c / i.cols, y0 + mapH, grid)
            for (r in 1 until i.rows) p.canvas.drawLine(x0, y0 + mapH * r / i.rows, x0 + mapW, y0 + mapH * r / i.rows, grid)
            for (c in 0 until i.cols) p.canvas.drawText("${c + 1}", x0 + mapW * (c + 0.5f) / i.cols - 3, y0 - 2, small)
            for (r in 0 until i.rows) p.canvas.drawText(panelinspect.vision.PanelLocator.rowLabel(r), x0 - 9, y0 + mapH * (r + 0.5f) / i.rows + 3, small)
            p.canvas.drawRect(x0, y0, x0 + mapW, y0 + mapH, frame)
            val dot = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.rgb(40, 160, 70) }
            val num = paint(8f, true)
            for (d in conf) {
                val (cx, cy) = if (d.xMm != null) (x0 + (d.xMm * sx).toFloat()) to (y0 + (d.yMm!! * sy).toFloat())
                else zoneCentre(d.zone, i)?.let { (zx, zy) -> (x0 + (zx * sx).toFloat()) to (y0 + (zy * sy).toFloat()) } ?: continue
                p.canvas.drawCircle(cx, cy, 5f, dot)
                p.canvas.drawText("${d.no}", cx + 6, cy + 3, num)
            }
            p.y = y0 + mapH + 18
        }

        if (i.locating == "scan3d") {
            i.scan?.messages?.forEach { line(it, paint(8f, color = Color.DKGRAY), 11f) }
            line("3D positions: panel frame, origin at the start corner, X along the length, Z up; along and across measured on the surface.", paint(8f, color = Color.DKGRAY), 14f)
            val keys = i.settings.tableColumns
            val heads = AppSettings.TABLE_COLUMNS.filter { it.first in keys }
            val width = (p.w - 2 * p.m) / heads.size.coerceAtLeast(1)
            fun row3(vals: List<String>, pt: Paint) {
                p.need(14f); var x = p.m
                for (v in vals) { p.canvas.drawText(v.take(14), x, p.y + 10, pt); x += width }
                p.y += 14f
            }
            row3(heads.map { it.second }, bb)
            for (d in i.defects) row3(heads.map { (k, _) -> cell3d(i, d, k) }, b)
            p.y += 12
        }

        // defect table
        val cols = listOf("No" to 24f, "Zone" to 34f, "X mm" to 42f, "Y mm" to 42f, "Type" to 70f, "Sev." to 26f, "Text" to 90f,
            "Length mm" to 52f, "Status" to 60f, "Position" to 70f)
        fun row(vals: List<String>, pt: Paint) {
            p.need(14f); var x = p.m
            for ((k, v) in vals.withIndex()) { p.canvas.drawText(v.take(18), x, p.y + 10, pt); x += cols[k].second }
            p.y += 14f
        }
        row(cols.map { it.first }, bb)
        for (d in i.defects) row(listOf("${d.no}", d.zone ?: "—", f(d.xMm, 0), f(d.yMm, 0), i.settings.defectName(d.typeCode),
            d.severity?.toString() ?: "", d.text, f(d.lengthMm), d.status, d.quality), b)
        p.y += 10

        // a block per confirmed defect: overview crop and close-ups
        for (d in conf) {
            p.need(170f)
            line("Defect ${d.no} — ${i.settings.defectName(d.typeCode)}  zone ${d.zone ?: "—"}  severity ${d.severity ?: "—"}  " +
                (if (d.lengthMm != null) "length ${f(d.lengthMm)} mm  " else "") + (if (d.text.isNotBlank()) "text \"${d.text}\"" else ""), bb)
            if (d.notes.isNotBlank()) line("Notes: ${d.notes}")
            val thumbs = ArrayList<Bitmap>()
            crop(store, i, d)?.let { thumbs += it }
            for (c in d.closeUps) Images.load(store.file(i.rootId, c.photo))?.let { thumbs += Images.scaled(it, 600) }
            var x = p.m
            val hgt = 130f
            for (bmp in thumbs.take(3)) {
                val wd = hgt * bmp.width / bmp.height
                p.canvas.drawBitmap(bmp, null, RectF(x, p.y, x + wd, p.y + hgt), null)
                x += wd + 8
            }
            p.y += hgt + 12
        }

        // confirmation
        p.need(90f)
        p.y += 8
        if (i.status == "draft") line("Not confirmed (draft)", bb)
        else line("Confirmed by ${i.confirmedBy} on ${i.confirmedAt} (revision ${i.revision})", bb)
        i.signature?.let { sig -> Images.load(store.file(i.rootId, sig))?.let { s ->
            p.need(60f); p.canvas.drawBitmap(s, null, RectF(p.m, p.y, p.m + 160f, p.y + 60f * s.height / s.width * 160 / 60), null); p.y += 64f
        } }
        line("Visual inspection assistance (proof of concept). Sample data.", paint(8f, color = Color.GRAY))
        p.finish()
        FileOutputStream(out).use { doc.writeTo(it) }
        doc.close()
    }

    /** One cell of the 3D position table. */
    fun cell3d(i: Inspection, d: Defect, key: String): String = when (key) {
        "no" -> "${d.no}"
        "zone" -> d.zone ?: "—"
        "type" -> i.settings.defectName(d.typeCode).ifBlank { "—" }
        "severity" -> d.severity?.toString() ?: "—"
        "x" -> f(d.x3)
        "y" -> f(d.y3)
        "z" -> f(d.z3)
        "along" -> f(d.xMm)
        "across" -> f(d.yMm)
        "position" -> d.quality
        "status" -> d.status
        else -> ""
    }

    fun statusText(i: Inspection) = when (i.status) {
        "confirmed" -> "confirmed"
        "superseded" -> "superseded by a newer revision"
        else -> "draft"
    }

    private fun zoneCentre(zone: String?, i: Inspection): Pair<Double, Double>? {
        val z = zone ?: return null
        val letters = z.takeWhile { it.isLetter() }
        val col = z.drop(letters.length).toIntOrNull() ?: return null
        var r = 0
        for (ch in letters) r = r * 26 + (ch - 'A' + 1)
        r -= 1
        val l = i.lengthMm ?: return null; val w = i.widthMm ?: return null
        return (l / i.cols * (col - 0.5)) to (w / i.rows * (r + 0.5))
    }

    /** The area around a sticker on its overview photo: sticker plus the search area each side. */
    fun crop(store: InspectionStore, i: Inspection, d: Defect): Bitmap? {
        val (photo, width, _) = i.photoOf(d) ?: return null
        val bmp = Images.load(store.file(i.rootId, photo)) ?: return null
        val rPx = d.nr * width
        val half = (rPx * (1 + 2 * i.settings.searchAreaMm / i.settings.stickerDiameterMm)).toInt().coerceAtLeast(40)
        val cx = (d.nx * bmp.width).toInt(); val cy = (d.ny * bmp.height).toInt()
        val l = (cx - half).coerceIn(0, bmp.width - 1); val tp = (cy - half).coerceIn(0, bmp.height - 1)
        val r = (cx + half).coerceIn(l + 1, bmp.width); val bt = (cy + half).coerceIn(tp + 1, bmp.height)
        return Bitmap.createBitmap(bmp, l, tp, r - l, bt - tp)
    }

    /** Writes the report files of an inspection; returns them. */
    fun write(ctx: Context, store: InspectionStore, i: Inspection): List<File> {
        val dir = File(store.dir(i.rootId), "rev${i.revision}").apply { mkdirs() }
        val files = ArrayList<File>()
        val base = "${safe(i.panelId)}_rev${i.revision}"
        if (i.settings.reportPdf) File(dir, "$base.pdf").also { pdf(ctx, store, i, it); files += it }
        if (i.settings.reportCsv) File(dir, "$base.csv").also { it.writeText(csv(i)); files += it }
        File(dir, "$base.json").also { it.writeText(json.encodeToString(Inspection.serializer(), i)); files += it }
        return files
    }

    fun safe(s: String) = s.replace(Regex("[^A-Za-z0-9._-]"), "_").ifBlank { "panel" }

    /** One zip with the report, the inspection data and its photos. */
    fun exportZip(ctx: Context, store: InspectionStore, i: Inspection): File {
        val files = write(ctx, store, i)
        val out = File(File(ctx.cacheDir, "exports").apply { mkdirs() }, "${safe(i.panelId)}_rev${i.revision}.zip")
        ZipOutputStream(FileOutputStream(out)).use { z ->
            for (f in files) add(z, f, f.name)
            val photos = i.overviews.map { it.photo } + i.scanShots.map { it.photo } + i.defects.flatMap { d -> d.closeUps.map { it.photo } } + listOfNotNull(i.signature)
            for (ph in photos.distinct()) add(z, store.file(i.rootId, ph), "photos/$ph")
            if (i.settings.exportOriginals) {
                val orig = i.overviews.map { it.original } + i.scanShots.map { it.original } + i.defects.flatMap { d -> d.closeUps.map { it.original } }
                for (o in orig.distinct()) add(z, store.file(i.rootId, "originals/$o"), "originals/$o")
            }
        }
        return out
    }

    /**
     * Training records of all confirmed inspections (latest revisions): the close-up photos with a drawn outline,
     * labels in the YOLO segmentation format, the classes, and a manifest.
     */
    fun exportTraining(ctx: Context, store: InspectionStore, s: AppSettings): Pair<File, Int> {
        val out = File(File(ctx.cacheDir, "exports").apply { mkdirs() }, "training-set.zip")
        var n = 0
        ZipOutputStream(FileOutputStream(out)).use { z ->
            val manifest = StringBuilder("image,panel_id,revision,defect_no,zone,type_code,severity,text,length_mm\n")
            for (i in store.list().filter { it.status == "confirmed" }) {
                for (d in i.confirmedDefects) {
                    val c = d.closeUps.getOrNull(d.outlinePhoto) ?: continue
                    if (d.outline.size < 3) continue
                    val cls = s.defectTypes.indexOfFirst { it.code == d.typeCode }.coerceAtLeast(0)
                    val name = "${safe(i.panelId)}_r${i.revision}_d${d.no}"
                    add(z, store.file(i.rootId, c.photo), "images/$name.jpg")
                    z.putNextEntry(ZipEntry("labels/$name.txt"))
                    z.write((panelinspect.vision.Labels.yoloSeg(cls, d.outline.map { panelinspect.vision.P(it[0], it[1]) }) + "\n").toByteArray())
                    z.closeEntry()
                    manifest.append("images/$name.jpg,${i.panelId},${i.revision},${d.no},${d.zone ?: ""},${d.typeCode ?: ""},${d.severity ?: ""},\"${d.text.replace("\"", "'")}\",${f(d.lengthMm)}\n")
                    n++
                }
            }
            z.putNextEntry(ZipEntry("classes.txt")); z.write(s.defectTypes.joinToString("\n") { it.code + " " + it.name }.toByteArray()); z.closeEntry()
            z.putNextEntry(ZipEntry("data.yaml"))
            z.write(("path: .\ntrain: images\nval: images\nnames:\n" + s.defectTypes.mapIndexed { k, t -> "  $k: ${t.name}" }.joinToString("\n") + "\n").toByteArray())
            z.closeEntry()
            z.putNextEntry(ZipEntry("manifest.csv")); z.write(manifest.toString().toByteArray()); z.closeEntry()
        }
        return out to n
    }

    private fun add(z: ZipOutputStream, f: File, name: String) {
        if (!f.exists()) return
        z.putNextEntry(ZipEntry(name)); f.inputStream().use { it.copyTo(z) }; z.closeEntry()
    }

    /**
     * Printable markers, at real size on A4: each a white label with the black marker, its number, and for corner
     * labels which corner it goes on. Print at 100 % ("actual size"); the 100 mm line checks the scale.
     */
    fun markersPdf(out: File, ids: List<Pair<Int, String>>, sizeMm: Double, marginMm: Double) {
        val doc = PdfDocument()
        val pageW = 595; val pageH = 842
        val label = ((sizeMm + 2 * marginMm) * PT_PER_MM).toFloat()
        val gap = 28f
        val perRow = ((pageW - 60) / (label + gap)).toInt().coerceAtLeast(1)
        val perCol = ((pageH - 110) / (label + gap + 14)).toInt().coerceAtLeast(1)
        val txt = paint(9f)
        val cut = Paint().apply { color = Color.GRAY; style = Paint.Style.STROKE; strokeWidth = 0.5f; pathEffect = android.graphics.DashPathEffect(floatArrayOf(3f, 3f), 0f) }
        ids.chunked(perRow * perCol).forEachIndexed { pi, chunk ->
            val page = doc.startPage(PdfDocument.PageInfo.Builder(pageW, pageH, pi + 1).create())
            val c = page.canvas
            c.drawText("Markers ${f(sizeMm, 0)} mm — print at 100 % (actual size). This line must measure 100 mm:", 30f, 30f, txt)
            val lineLen = (100 * PT_PER_MM).toFloat()
            c.drawLine(30f, 42f, 30f + lineLen, 42f, Paint().apply { strokeWidth = 1.5f })
            chunk.forEachIndexed { k, (id, caption) ->
                val x = 30f + (k % perRow) * (label + gap)
                val y = 70f + (k / perRow) * (label + gap + 14)
                c.drawRect(x, y, x + label, y + label, cut)
                val side = (sizeMm * PT_PER_MM).toFloat()
                val off = (marginMm * PT_PER_MM).toFloat()
                val bmp = markerBitmap(id, 600)
                c.drawBitmap(bmp, Rect(0, 0, bmp.width, bmp.height), RectF(x + off, y + off, x + off + side, y + off + side),
                    Paint().apply { isFilterBitmap = false })
                c.drawText("No. $id  $caption  ↑ top", x, y + label + 11f, txt)
            }
            doc.finishPage(page)
        }
        FileOutputStream(out).use { doc.writeTo(it) }
        doc.close()
    }

    private fun markerBitmap(id: Int, px: Int): Bitmap {
        val m: Mat = MarkerDetector.render(id, px)
        val bmp = Bitmap.createBitmap(m.cols(), m.rows(), Bitmap.Config.ARGB_8888)
        Utils.matToBitmap(m, bmp)
        m.release()
        return bmp
    }

    @Suppress("unused")
    private fun Canvas.noop() = Unit
}
