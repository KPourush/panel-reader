package io.github.kpourush.panelreader.data

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.provider.DocumentsContract
import io.github.kpourush.panelreader.archive.ARCHIVE_RE
import io.github.kpourush.panelreader.archive.ChannelReader
import io.github.kpourush.panelreader.archive.ComicSource
import io.github.kpourush.panelreader.archive.Kind
import io.github.kpourush.panelreader.archive.PageRef
import io.github.kpourush.panelreader.archive.Rar
import io.github.kpourush.panelreader.archive.isPageName
import io.github.kpourush.panelreader.archive.naturalOrder
import io.github.kpourush.panelreader.archive.openFd
import io.github.kpourush.panelreader.archive.pagesToJson
import io.github.kpourush.panelreader.archive.readZipIndex
import io.github.kpourush.panelreader.archive.sniff
import io.github.kpourush.panelreader.archive.stripExt
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.IOException
import java.security.MessageDigest

class ScanResult(val added: Int, val updated: Int, val unchanged: Int, val removed: Int, val errors: List<String>)

/**
 * Index the linked folder: every sub-folder is a series (cover.jpg, details.json, volumes);
 * archives directly in the picked folder form a series named after it. Only the archive's
 * directory is read; pages are read from the file when shown. Nothing is copied.
 */
class Scanner(private val ctx: Context) {
    private val dao = AppDb.get(ctx).dao()

    private class Doc(val id: String, val name: String, val isDir: Boolean, val size: Long, val mtime: Long)

    private fun children(tree: Uri, parentId: String): List<Doc> {
        val uri = DocumentsContract.buildChildDocumentsUriUsingTree(tree, parentId)
        val cols = arrayOf(
            DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE, DocumentsContract.Document.COLUMN_SIZE,
            DocumentsContract.Document.COLUMN_LAST_MODIFIED,
        )
        val out = ArrayList<Doc>()
        val cursor = ctx.contentResolver.query(uri, cols, null, null, null) ?: throw IOException("the folder can't be listed right now")
        cursor.use { c ->
            while (c.moveToNext()) {
                val name = c.getString(1) ?: continue
                if (name.startsWith(".")) continue
                out.add(Doc(c.getString(0), name, c.getString(2) == DocumentsContract.Document.MIME_TYPE_DIR, c.getLong(3), c.getLong(4)))
            }
        }
        return out
    }

    suspend fun scan(tree: Uri, progress: (String) -> Unit): ScanResult {
        val rootId = DocumentsContract.getTreeDocumentId(tree)
        val rootName = rootId.substringAfterLast(':').substringAfterLast('/').ifEmpty { "Comics" }
        val known = dao.comics().associateBy { it.id }
        val seen = HashSet<String>()
        var added = 0; var updated = 0; var unchanged = 0
        val errors = ArrayList<String>()

        val top = children(tree, rootId)
        val groups = ArrayList<Triple<String, String, List<Doc>>>() // series id, folder name, files
        if (top.any { !it.isDir && ARCHIVE_RE.containsMatchIn(it.name) }) groups.add(Triple(rootId, rootName, top.filter { !it.isDir }))
        for (d in top.filter { it.isDir }.sortedWith { a, b -> naturalOrder.compare(a.name, b.name) }) {
            groups.add(Triple(d.id, d.name, children(tree, d.id).filter { !it.isDir }))
        }

        for ((seriesId, folder, files) in groups) {
            val archives = files.filter { ARCHIVE_RE.containsMatchIn(it.name) }.sortedWith { a, b -> naturalOrder.compare(a.name, b.name) }
            if (archives.isEmpty()) continue
            val series = readSeries(tree, seriesId, folder, files)
            dao.put(series)
            for (f in archives) {
                val title = stripExt(f.name)
                val label = "${series.title} · $title"
                seen.add(f.id)
                val old = known[f.id]
                if (old != null && old.size == f.size && old.mtime == f.mtime) {
                    if (old.missing) { dao.missing(old.id, false); added++ } else unchanged++
                    continue
                }
                progress(label)
                try {
                    val uri = DocumentsContract.buildDocumentUriUsingTree(tree, f.id)
                    val (format, pages) = openFd(ctx, uri, label).use { pfd ->
                        val ch = FileInputStream(pfd.fileDescriptor).channel
                        val head = ByteArray(8).also { ch.read(java.nio.ByteBuffer.wrap(it), 0) }
                        when (sniff(head)) {
                            Kind.ZIP -> {
                                val idx = readZipIndex(ChannelReader(ch), ch.size()).filter { isPageName(it.name) }
                                if (idx.any { it.encrypted }) throw IllegalStateException("password-protected")
                                idx.firstOrNull { it.method != 0 && it.method != 8 }?.let {
                                    throw IllegalStateException("uses ZIP compression method ${it.method}; only stored and deflate are supported")
                                }
                                "zip" to idx.sortedWith { a, b -> naturalOrder.compare(a.name, b.name) }.map { PageRef(it.name, it) }
                            }
                            Kind.RAR4, Kind.RAR5 -> {
                                val names = Rar.list(pfd)
                                "rar" to names.withIndex().filter { isPageName(it.value) }
                                    .sortedWith { a, b -> naturalOrder.compare(a.value, b.value) }
                                    .map { PageRef(it.value, rarIndex = it.index) }
                            }
                            Kind.OTHER -> throw IllegalStateException("not a ZIP or RAR archive (CB7 and others are not supported)")
                        }
                    }
                    if (pages.isEmpty()) throw IllegalStateException("no images found in this archive")
                    var comic = Comic(
                        id = f.id, seriesId = seriesId, title = title, uri = uri.toString(), size = f.size, mtime = f.mtime,
                        format = format, pages = pagesToJson(pages), pageCount = pages.size,
                    )
                    if (old != null) {
                        comic = comic.copy(page = minOf(old.page, pages.size - 1), panel = old.panel, rtl = old.rtl, fullPage = old.fullPage, lastReadAt = old.lastReadAt, addedAt = old.addedAt, hidden = old.hidden)
                        dao.clearDetections(old.id)
                    }
                    comic = comic.copy(cover = runCatching { makeCover(comic) }.getOrNull())
                    dao.put(comic)
                    old?.cover?.let { if (it != comic.cover) File(it).delete() }
                    if (old == null) added++ else updated++
                } catch (e: Exception) {
                    errors.add("$label: ${e.message ?: e.javaClass.simpleName}")
                }
            }
        }
        // Volumes whose files are gone leave the shelf but keep their progress and fixes in case they return.
        var removed = 0
        for (c in known.values) if (c.id !in seen && !c.missing) { dao.missing(c.id, true); removed++ }
        return ScanResult(added, updated, unchanged, removed, errors)
    }

    private fun readSeries(tree: Uri, id: String, folder: String, files: List<Doc>): Series {
        val cover = files.firstOrNull { it.name.matches(Regex("(?i)cover\\.(jpe?g|png|webp)")) }
        val details = files.firstOrNull { it.name.equals("details.json", ignoreCase = true) }
        var s = Series(id = id, title = folder, coverUri = cover?.let { DocumentsContract.buildDocumentUriUsingTree(tree, it.id).toString() })
        if (details != null) runCatching {
            val text = ctx.contentResolver.openInputStream(DocumentsContract.buildDocumentUriUsingTree(tree, details.id))!!.use { it.readBytes().decodeToString() }
            val j = JSONObject(text)
            fun str(k: String) = j.optString(k, "").trim().ifEmpty { null }
            val genre = j.opt("genre")
            s = s.copy(
                title = str("title") ?: folder, author = str("author"), artist = str("artist"), description = str("description"),
                status = j.opt("status")?.toString(),
                genres = when (genre) {
                    is org.json.JSONArray -> (0 until genre.length()).joinToString(", ") { genre.getString(it) }
                    is String -> genre
                    else -> null
                },
            )
        }
        return s
    }

    /** Small JPEG of the first page, kept in app storage for the shelf. */
    private fun makeCover(c: Comic): String {
        val bytes = ComicSource(ctx, c).use { it.read(0) }
        val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, o)
        var sample = 1
        while (o.outWidth / (sample * 2) >= 300) sample *= 2
        val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
            ?: throw IllegalStateException("cover not decodable")
        val dir = File(ctx.filesDir, "covers").apply { mkdirs() }
        val hash = MessageDigest.getInstance("SHA-1").digest(c.id.toByteArray()).joinToString("") { "%02x".format(it) }
        val f = File(dir, "$hash-${c.mtime}.jpg")
        f.outputStream().use { bmp.compress(Bitmap.CompressFormat.JPEG, 85, it) }
        return f.absolutePath
    }
}
