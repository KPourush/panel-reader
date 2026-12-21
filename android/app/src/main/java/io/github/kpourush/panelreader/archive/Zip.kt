package io.github.kpourush.panelreader.archive

import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.channels.FileChannel
import java.util.zip.Inflater

/**
 * Random-access ZIP reading (port of web/src/lib/zip.ts): parse the central directory, then read
 * one entry at a time. Never loads the whole archive, so multi-GB CBZs open instantly.
 * Stored (0) and deflate (8) entries, ZIP64.
 */
class ZipEntry(val name: String, val method: Int, val csize: Long, val usize: Long, val lho: Long, val encrypted: Boolean)

class ArchiveException(message: String) : Exception(message)

/** Positional reads over a file (a SAF file descriptor's channel, or a File in tests). */
fun interface RandomReader {
    fun read(pos: Long, len: Int): ByteBuffer
}

class ChannelReader(private val ch: FileChannel) : RandomReader {
    val size: Long get() = ch.size()
    override fun read(pos: Long, len: Int): ByteBuffer {
        val buf = ByteBuffer.allocate(len).order(ByteOrder.LITTLE_ENDIAN)
        var p = pos
        while (buf.hasRemaining()) {
            val n = ch.read(buf, p)
            if (n < 0) throw ArchiveException("Unexpected end of file.")
            p += n
        }
        buf.flip()
        return buf
    }
}

private fun ByteBuffer.u16(o: Int) = getShort(o).toInt() and 0xffff
private fun ByteBuffer.u32(o: Int) = getInt(o).toLong() and 0xffffffffL

fun readZipIndex(r: RandomReader, size: Long): List<ZipEntry> {
    val tailLen = minOf(size, 22L + 65535 + 20).toInt()
    val tail = r.read(size - tailLen, tailLen)
    var eocd = -1
    for (i in tailLen - 22 downTo 0) {
        if (tail.getInt(i) == 0x06054b50) { eocd = i; break }
    }
    if (eocd < 0) throw ArchiveException("Not a ZIP file (no end-of-central-directory record).")
    var count = tail.u16(eocd + 10).toLong()
    var cdSize = tail.u32(eocd + 12)
    var cdOffset = tail.u32(eocd + 16)
    if (count == 0xffffL || cdSize == 0xffffffffL || cdOffset == 0xffffffffL) {
        val loc = eocd - 20
        if (loc < 0 || tail.getInt(loc) != 0x07064b50) throw ArchiveException("Broken ZIP64 archive.")
        val z64 = r.read(tail.getLong(loc + 8), 56)
        if (z64.getInt(0) != 0x06064b50) throw ArchiveException("Broken ZIP64 archive.")
        count = z64.getLong(32)
        cdSize = z64.getLong(40)
        cdOffset = z64.getLong(48)
    }
    if (cdSize > Int.MAX_VALUE) throw ArchiveException("ZIP directory too large.")
    val cd = r.read(cdOffset, cdSize.toInt())
    val out = ArrayList<ZipEntry>()
    var p = 0
    var n = 0L
    while (n < count && p + 46 <= cd.limit()) {
        if (cd.getInt(p) != 0x02014b50) throw ArchiveException("Damaged ZIP central directory.")
        val flags = cd.u16(p + 8)
        val method = cd.u16(p + 10)
        var csize = cd.u32(p + 20)
        var usize = cd.u32(p + 24)
        val nameLen = cd.u16(p + 28)
        val extraLen = cd.u16(p + 30)
        val commentLen = cd.u16(p + 32)
        var lho = cd.u32(p + 42)
        val nameBytes = ByteArray(nameLen)
        cd.position(p + 46); cd.get(nameBytes); cd.position(0)
        val name = String(nameBytes, Charsets.UTF_8)
        var e = p + 46 + nameLen
        val eEnd = e + extraLen
        while (e + 4 <= eEnd) {
            val id = cd.u16(e); val len = cd.u16(e + 2)
            if (id == 0x0001) {
                var q = e + 4
                if (usize == 0xffffffffL) { usize = cd.getLong(q); q += 8 }
                if (csize == 0xffffffffL) { csize = cd.getLong(q); q += 8 }
                if (lho == 0xffffffffL) { lho = cd.getLong(q); q += 8 }
            }
            e += 4 + len
        }
        out.add(ZipEntry(name, method, csize, usize, lho, (flags and 1) == 1))
        p = eEnd + commentLen
        n++
    }
    return out
}

fun readZipEntry(r: RandomReader, e: ZipEntry): ByteArray {
    if (e.encrypted) throw ArchiveException("${e.name} is password-protected.")
    val lh = r.read(e.lho, 30)
    if (lh.getInt(0) != 0x04034b50) throw ArchiveException("Damaged ZIP entry: ${e.name}")
    val start = e.lho + 30 + lh.u16(26) + lh.u16(28)
    if (e.csize > Int.MAX_VALUE || e.usize > Int.MAX_VALUE) throw ArchiveException("${e.name} is too large.")
    val data = r.read(start, e.csize.toInt())
    val bytes = ByteArray(data.remaining()).also { data.get(it) }
    return when (e.method) {
        0 -> bytes
        8 -> {
            val inf = Inflater(true)
            try {
                inf.setInput(bytes)
                val out = ByteArray(e.usize.toInt())
                var off = 0
                while (off < out.size && !inf.finished()) {
                    val k = inf.inflate(out, off, out.size - off)
                    if (k == 0 && (inf.needsInput() || inf.needsDictionary())) break
                    off += k
                }
                if (off != out.size) throw ArchiveException("Damaged ZIP entry: ${e.name}")
                out
            } finally {
                inf.end()
            }
        }
        else -> throw ArchiveException("${e.name} uses ZIP compression method ${e.method}, which is not supported (only stored and deflate).")
    }
}
