package io.github.kpourush.panelreader.archive

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.RandomAccessFile
import java.util.zip.CRC32
import java.util.zip.ZipEntry as JZipEntry
import java.util.zip.ZipOutputStream

class ZipTest {
    private fun zip(entries: List<Triple<String, ByteArray, Boolean>>): File {
        val f = File.createTempFile("ziptest", ".cbz")
        ZipOutputStream(f.outputStream()).use { z ->
            for ((name, data, stored) in entries) {
                val e = JZipEntry(name)
                if (stored) {
                    e.method = JZipEntry.STORED; e.size = data.size.toLong(); e.compressedSize = data.size.toLong()
                    e.crc = CRC32().also { it.update(data) }.value
                }
                z.putNextEntry(e); z.write(data); z.closeEntry()
            }
        }
        return f
    }

    @Test
    fun readsStoredAndDeflatedEntriesInPlace() {
        val a = ByteArray(5000) { (it % 251).toByte() }
        val b = "hello ".repeat(2000).toByteArray()
        val f = zip(listOf(Triple("Vol/002.jpg", a, true), Triple("Vol/001.png", b, false), Triple("__MACOSX/._x.jpg", a, true)))
        RandomAccessFile(f, "r").use { raf ->
            val r = ChannelReader(raf.channel)
            val idx = readZipIndex(r, r.size)
            assertEquals(3, idx.size)
            assertEquals(listOf(0, 8), idx.take(2).map { it.method })
            assertArrayEquals(a, readZipEntry(r, idx[0]))
            assertArrayEquals(b, readZipEntry(r, idx[1]))
            val pages = idx.filter { isPageName(it.name) }.map { it.name }.sortedWith(naturalOrder)
            assertEquals(listOf("Vol/001.png", "Vol/002.jpg"), pages)
        }
    }

    @Test
    fun rejectsNonZip() {
        val f = File.createTempFile("ziptest", ".cbz").apply { writeBytes(ByteArray(100)) }
        RandomAccessFile(f, "r").use { raf ->
            val r = ChannelReader(raf.channel)
            val e = runCatching { readZipIndex(r, r.size) }.exceptionOrNull()
            assertTrue(e is ArchiveException)
        }
    }

    @Test
    fun naturalOrderAndSniff() {
        assertEquals(listOf("Vol. 2", "vol. 10", "Vol. 100"), listOf("Vol. 100", "vol. 10", "Vol. 2").sortedWith(naturalOrder))
        assertEquals(Kind.RAR5, sniff(byteArrayOf(0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00)))
        assertEquals(Kind.RAR4, sniff(byteArrayOf(0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00)))
        assertEquals(Kind.ZIP, sniff(ByteArrayOutputStream().apply { write(byteArrayOf(0x50, 0x4b, 3, 4)) }.toByteArray()))
    }
}
