package io.github.kpourush.panelreader.archive

import android.content.Context
import android.net.Uri
import android.os.ParcelFileDescriptor
import io.github.kpourush.panelreader.data.Comic
import me.zhanghai.android.libarchive.Archive
import me.zhanghai.android.libarchive.ArchiveEntry
import org.json.JSONArray
import org.json.JSONObject
import java.io.Closeable
import java.io.FileInputStream
import java.io.FileNotFoundException
import java.nio.ByteBuffer

/** A page entry: a ZIP entry (z set) or the n-th header of a RAR archive (rarIndex set). */
class PageRef(val name: String, val z: ZipEntry? = null, val rarIndex: Int = -1)

fun pagesToJson(pages: List<PageRef>): String = JSONArray().apply {
    for (p in pages) put(JSONObject().apply {
        put("n", p.name)
        p.z?.let { put("m", it.method); put("c", it.csize); put("u", it.usize); put("o", it.lho) }
        if (p.rarIndex >= 0) put("r", p.rarIndex)
    })
}.toString()

fun pagesFromJson(s: String): List<PageRef> {
    val a = JSONArray(s)
    return (0 until a.length()).map { i ->
        val o = a.getJSONObject(i)
        val name = o.getString("n")
        if (o.has("m")) PageRef(name, ZipEntry(name, o.getInt("m"), o.getLong("c"), o.getLong("u"), o.getLong("o"), false))
        else PageRef(name, rarIndex = o.optInt("r", -1))
    }
}

class FolderAccessException(message: String) : Exception(message)

fun openFd(ctx: Context, uri: Uri, label: String): ParcelFileDescriptor = try {
    ctx.contentResolver.openFileDescriptor(uri, "r") ?: throw FolderAccessException("Can't open $label.")
} catch (e: FileNotFoundException) {
    throw FolderAccessException("$label is no longer in the comics folder. Rescan the library.")
} catch (e: SecurityException) {
    throw FolderAccessException("No access to the comics folder any more. Link it again from the library.")
}

/** RAR4 and RAR5 through libarchive, reading the file descriptor in place. */
object Rar {
    private inline fun <T> open(pfd: ParcelFileDescriptor, block: (Long) -> T): T {
        val a = Archive.readNew()
        try {
            Archive.readSupportFormatRar(a)
            Archive.readSupportFormatRar5(a)
            Archive.readOpenFd(a, pfd.fd, 1 shl 16)
            return block(a)
        } finally {
            Archive.readFree(a)
        }
    }

    /** Header names in archive order (index = position). */
    fun list(pfd: ParcelFileDescriptor): List<String> = open(pfd) { a ->
        val names = ArrayList<String>()
        while (true) {
            val e = Archive.readNextHeader(a)
            if (e == 0L) break
            names.add(ArchiveEntry.pathnameUtf8(e) ?: String(ArchiveEntry.pathname(e) ?: ByteArray(0)))
            Archive.readDataSkip(a)
        }
        names
    }

    fun read(pfd: ParcelFileDescriptor, index: Int): ByteArray = open(pfd) { a ->
        var i = 0
        while (true) {
            val e = Archive.readNextHeader(a)
            if (e == 0L) throw ArchiveException("Page $index not found in the archive.")
            if (i++ < index) { Archive.readDataSkip(a); continue }
            val size = if (ArchiveEntry.sizeIsSet(e)) ArchiveEntry.size(e).toInt() else 8 shl 20
            var buf = ByteBuffer.allocateDirect(maxOf(size, 1))
            while (true) {
                if (!buf.hasRemaining()) {
                    if (ArchiveEntry.sizeIsSet(e)) break
                    val bigger = ByteBuffer.allocateDirect(buf.capacity() * 2); buf.flip(); bigger.put(buf); buf = bigger
                }
                val before = buf.position()
                Archive.readData(a, buf)
                if (buf.position() == before) break
            }
            buf.flip()
            return@open ByteArray(buf.remaining()).also { buf.get(it) }
        }
        @Suppress("UNREACHABLE_CODE") ByteArray(0)
    }
}

/** An open volume. Keeps one file descriptor open while reading (ZIP); RAR reopens per page. */
class ComicSource(private val ctx: Context, private val comic: Comic) : Closeable {
    val pages: List<PageRef> = pagesFromJson(comic.pages)
    private val uri = Uri.parse(comic.uri)
    private var pfd: ParcelFileDescriptor? = null
    private var reader: ChannelReader? = null

    @Synchronized
    fun read(i: Int): ByteArray {
        val p = pages[i]
        if (p.z != null) {
            val r = reader ?: run {
                val fd = openFd(ctx, uri, comic.title)
                val ch = FileInputStream(fd.fileDescriptor).channel
                if (ch.size() != comic.size) {
                    fd.close()
                    throw FolderAccessException("${comic.title} changed on disk. Rescan the library.")
                }
                pfd = fd
                ChannelReader(ch).also { reader = it }
            }
            return readZipEntry(r, p.z)
        }
        return openFd(ctx, uri, comic.title).use { Rar.read(it, p.rarIndex) }
    }

    @Synchronized
    override fun close() {
        pfd?.close(); pfd = null; reader = null
    }
}
