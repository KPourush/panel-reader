package io.github.kpourush.panelreader.data

import android.content.Context
import androidx.room.ColumnInfo
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase
import kotlinx.coroutines.flow.Flow

/** A series = one sub-folder of the linked comics folder (Mihon local-source layout). */
@Entity(tableName = "series")
data class Series(
    @PrimaryKey val id: String,
    val title: String,
    val author: String? = null,
    val artist: String? = null,
    val description: String? = null,
    val genres: String? = null,
    val status: String? = null,
    /** content:// URI of cover.jpg in the folder, read in place. */
    val coverUri: String? = null,
)

/** A volume: a CBZ/CBR in the linked folder, read in place through its document URI. */
@Entity(tableName = "comics")
data class Comic(
    @PrimaryKey val id: String,
    val seriesId: String,
    val title: String,
    val uri: String,
    val size: Long,
    val mtime: Long,
    /** "zip" or "rar". */
    val format: String,
    /** JSON array of page entries in reading order (see Pages.kt). */
    val pages: String,
    val pageCount: Int,
    val page: Int = 0,
    val panel: Int = 0,
    /** null = use the default reading direction; true = right to left. */
    val rtl: Boolean? = null,
    val fullPage: Boolean = false,
    val lastReadAt: Long = 0,
    val addedAt: Long = System.currentTimeMillis(),
    /** Small cover thumbnail in app storage (the only thing the app writes). */
    val cover: String? = null,
    /** Removed from the library by the user; the file stays and rescans keep it hidden. */
    val hidden: Boolean = false,
    /** The file is not in the folder right now. The row stays so progress survives if it comes back. */
    @ColumnInfo(defaultValue = "0") val missing: Boolean = false,
)

@Entity(tableName = "detections", primaryKeys = ["comicId", "page"])
data class DetectionRow(
    val comicId: String, val page: Int, val version: Int, val kind: String, val quads: String,
    /** Lettering on the page. */
    @ColumnInfo(defaultValue = "[]") val text: String = "[]",
)

/** Hand-made panel fixes; they override detection. */
@Entity(tableName = "overrides", primaryKeys = ["comicId", "page"])
data class OverrideRow(
    val comicId: String, val page: Int, val quads: String,
    /** Detector version this fix was last compared with; 0 = made before 0.5.0. */
    @ColumnInfo(defaultValue = "0") val version: Int = 0,
)

@Dao
interface LibraryDao {
    @Query("SELECT * FROM series") fun seriesFlow(): Flow<List<Series>>
    @Query("SELECT * FROM comics WHERE missing = 0") fun comicsFlow(): Flow<List<Comic>>
    @Query("SELECT * FROM comics") suspend fun comics(): List<Comic>
    @Query("SELECT * FROM series WHERE id = :id") suspend fun series(id: String): Series?
    @Query("SELECT * FROM comics WHERE id = :id") suspend fun comic(id: String): Comic?
    @Query("SELECT * FROM comics WHERE seriesId = :seriesId AND missing = 0") suspend fun volumes(seriesId: String): List<Comic>
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun put(s: Series)
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun put(c: Comic)
    @Query("UPDATE comics SET page = :page, panel = :panel, fullPage = :fullPage, lastReadAt = :at WHERE id = :id")
    suspend fun progress(id: String, page: Int, panel: Int, fullPage: Boolean, at: Long)
    @Query("UPDATE comics SET rtl = :rtl WHERE id = :id") suspend fun direction(id: String, rtl: Boolean?)
    @Query("UPDATE comics SET hidden = :hidden WHERE id = :id") suspend fun hide(id: String, hidden: Boolean)
    @Query("UPDATE comics SET missing = :missing WHERE id = :id") suspend fun missing(id: String, missing: Boolean)
    @Query("UPDATE comics SET page = pageCount - 1, panel = 0, lastReadAt = :at WHERE id = :id") suspend fun markRead(id: String, at: Long)
    @Query("UPDATE comics SET page = 0, panel = 0, lastReadAt = 0 WHERE id = :id") suspend fun markUnread(id: String)

    @Query("SELECT * FROM detections WHERE comicId = :comicId AND page = :page") suspend fun detection(comicId: String, page: Int): DetectionRow?
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun put(d: DetectionRow)
    @Query("DELETE FROM detections WHERE comicId = :comicId") suspend fun clearDetections(comicId: String)
    @Query("SELECT * FROM overrides WHERE comicId = :comicId AND page = :page") suspend fun override(comicId: String, page: Int): OverrideRow?
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun put(o: OverrideRow)
    @Query("DELETE FROM overrides WHERE comicId = :comicId AND page = :page") suspend fun resetOverride(comicId: String, page: Int)
    @Query("DELETE FROM overrides WHERE comicId = :comicId") suspend fun clearOverrides(comicId: String)
}

@Database(entities = [Series::class, Comic::class, DetectionRow::class, OverrideRow::class], version = 4, exportSchema = false)
abstract class AppDb : RoomDatabase() {
    abstract fun dao(): LibraryDao

    companion object {
        private val addMissing = object : Migration(1, 2) {
            override fun migrate(db: SupportSQLiteDatabase) = db.execSQL("ALTER TABLE comics ADD COLUMN missing INTEGER NOT NULL DEFAULT 0")
        }

        private val addFixVersion = object : Migration(2, 3) {
            override fun migrate(db: SupportSQLiteDatabase) = db.execSQL("ALTER TABLE overrides ADD COLUMN version INTEGER NOT NULL DEFAULT 0")
        }

        private val addText = object : Migration(3, 4) {
            override fun migrate(db: SupportSQLiteDatabase) = db.execSQL("ALTER TABLE detections ADD COLUMN text TEXT NOT NULL DEFAULT '[]'")
        }

        @Volatile private var db: AppDb? = null
        fun get(ctx: Context): AppDb = db ?: synchronized(this) {
            db ?: Room.databaseBuilder(ctx.applicationContext, AppDb::class.java, "panel-reader.db").addMigrations(addMissing, addFixVersion, addText).build().also { db = it }
        }
    }
}

/** What the rest of the page looks like while a panel is in focus. `dim` is how much black covers it. */
enum class Surroundings(val label: String, val dim: Float) {
    VISIBLE("visible", 0f), DIM("dimmed", 0.8f), DARK("dark", 1f);

    fun next() = entries[(ordinal + 1) % entries.size]
}

/** How tall capitals should at least appear in panel view, in dp (times the phone's font size setting). */
enum class TextSize(val label: String, val dp: Int) {
    OFF("off", 0), NORMAL("normal", 10), LARGE("large", 13);

    fun next() = entries[(ordinal + 1) % entries.size]
}

/** Small settings: the linked folder, default direction, surroundings, text size, sort order. */
class Settings(ctx: Context) {
    private val sp = ctx.getSharedPreferences("settings", Context.MODE_PRIVATE)
    var treeUri: String?
        get() = sp.getString("tree", null)
        set(v) = sp.edit().putString("tree", v).apply()
    var defaultRtl: Boolean
        get() = sp.getBoolean("rtl", false)
        set(v) = sp.edit().putBoolean("rtl", v).apply()
    var surroundings: Surroundings
        get() = Surroundings.entries.firstOrNull { it.name == sp.getString("surroundings", null) } ?: Surroundings.DARK
        set(v) = sp.edit().putString("surroundings", v.name).apply()
    var textSize: TextSize
        get() = TextSize.entries.firstOrNull { it.name == sp.getString("textSize", null) } ?: TextSize.NORMAL
        set(v) = sp.edit().putString("textSize", v.name).apply()
    var sortByTitle: Boolean
        get() = sp.getBoolean("sortTitle", false)
        set(v) = sp.edit().putBoolean("sortTitle", v).apply()
}

val STATUS = mapOf("1" to "Ongoing", "2" to "Completed", "3" to "Licensed", "4" to "Publishing finished", "5" to "Cancelled", "6" to "On hiatus")
