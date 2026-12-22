package panelinspect.app

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import kotlinx.serialization.json.Json
import java.io.File
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter

val json = Json { ignoreUnknownKeys = true; encodeDefaults = true; prettyPrint = true }

fun nowText(): String = LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss"))

/** Settings, kept on the device; the JSON file export and import use the same format. */
class SettingsStore(ctx: Context) {
    private val prefs = ctx.getSharedPreferences("settings", Context.MODE_PRIVATE)
    fun load(): AppSettings = prefs.getString("json", null)?.let {
        runCatching { json.decodeFromString(AppSettings.serializer(), it) }.getOrNull()
    } ?: AppSettings()
    fun save(s: AppSettings) = prefs.edit().putString("json", json.encodeToString(AppSettings.serializer(), s)).apply()
    fun export(s: AppSettings) = json.encodeToString(AppSettings.serializer(), s)
    fun import(text: String): AppSettings = json.decodeFromString(AppSettings.serializer(), text)
}

/**
 * The inspections, in a local SQLite database: one row per revision with the inspection as a JSON document, and
 * columns for the list. Photos are files under files/inspections/<root id>/, shared by the revisions.
 */
class InspectionStore(private val ctx: Context) : SQLiteOpenHelper(ctx, "inspections.db", null, 1) {
    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """CREATE TABLE inspections (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                root_id INTEGER NOT NULL DEFAULT 0,
                revision INTEGER NOT NULL DEFAULT 1,
                panel_id TEXT NOT NULL,
                status TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                doc TEXT NOT NULL)""",
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {}

    fun dir(rootId: Long) = File(ctx.filesDir, "inspections/$rootId").apply { mkdirs() }
    fun file(rootId: Long, rel: String) = File(dir(rootId), rel)

    fun list(): List<Inspection> = readableDatabase.rawQuery("SELECT doc FROM inspections ORDER BY id DESC", null).use { c ->
        buildList { while (c.moveToNext()) runCatching { add(json.decodeFromString(Inspection.serializer(), c.getString(0))) } }
    }

    fun get(id: Long): Inspection? = readableDatabase.rawQuery("SELECT doc FROM inspections WHERE id = ?", arrayOf(id.toString())).use { c ->
        if (c.moveToNext()) json.decodeFromString(Inspection.serializer(), c.getString(0)) else null
    }

    /** Saves a new inspection (id 0) or an existing one; a locked revision can't be changed except to supersede it. */
    fun save(i: Inspection): Inspection {
        val db = writableDatabase
        if (i.id == 0L) {
            val v = ContentValues().apply {
                put("panel_id", i.panelId); put("status", i.status); put("created_at", i.createdAt)
                put("updated_at", nowText()); put("doc", "{}"); put("revision", i.revision)
            }
            val id = db.insert("inspections", null, v)
            val saved = i.copy(id = id, rootId = if (i.rootId == 0L) id else i.rootId)
            write(db, saved)
            return saved
        }
        val current = get(i.id)
        require(current == null || !current.locked || i.status == "superseded") { "This revision is locked" }
        write(db, i)
        return i
    }

    private fun write(db: SQLiteDatabase, i: Inspection) {
        val v = ContentValues().apply {
            put("root_id", i.rootId); put("revision", i.revision); put("panel_id", i.panelId)
            put("status", i.status); put("updated_at", nowText()); put("doc", json.encodeToString(Inspection.serializer(), i))
        }
        db.update("inspections", v, "id = ?", arrayOf(i.id.toString()))
    }

    /** A new draft revision from a confirmed one; the old one is marked superseded. */
    fun newRevision(i: Inspection): Inspection {
        val next = save(i.copy(id = 0, revision = i.revision + 1, status = "draft", confirmedAt = null, confirmedBy = null,
            createdAt = nowText()))
        save(i.copy(status = "superseded"))
        return next
    }

    fun delete(i: Inspection) {
        require(!i.locked) { "Only drafts can be deleted" }
        writableDatabase.delete("inspections", "id = ?", arrayOf(i.id.toString()))
    }
}
