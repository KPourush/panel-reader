package io.github.kpourush.panelreader.archive

private val IMAGE_RE = Regex("\\.(jpe?g|png|webp|gif|avif|bmp)$", RegexOption.IGNORE_CASE)
val ARCHIVE_RE = Regex("\\.(cbz|zip|cbr|rar)$", RegexOption.IGNORE_CASE)

fun isPageName(path: String): Boolean {
    val base = path.substringAfterLast('/')
    return IMAGE_RE.containsMatchIn(base) && !base.startsWith(".") && !path.contains("__MACOSX/")
}

fun stripExt(name: String) = name.substringBeforeLast('.')

/** Natural, case-insensitive order: "Vol. 2" before "Vol. 10". */
val naturalOrder: Comparator<String> = Comparator { a, b ->
    var i = 0; var j = 0
    while (i < a.length && j < b.length) {
        val ca = a[i]; val cb = b[j]
        if (ca.isDigit() && cb.isDigit()) {
            var ie = i; while (ie < a.length && a[ie].isDigit()) ie++
            var je = j; while (je < b.length && b[je].isDigit()) je++
            val na = a.substring(i, ie).trimStart('0'); val nb = b.substring(j, je).trimStart('0')
            if (na.length != nb.length) return@Comparator na.length - nb.length
            val c = na.compareTo(nb)
            if (c != 0) return@Comparator c
            i = ie; j = je
        } else {
            val c = ca.lowercaseChar().compareTo(cb.lowercaseChar())
            if (c != 0) return@Comparator c
            i++; j++
        }
    }
    (a.length - i) - (b.length - j)
}

enum class Kind { ZIP, RAR4, RAR5, OTHER }

fun sniff(head: ByteArray): Kind {
    fun at(vararg b: Int) = head.size >= b.size && b.indices.all { head[it] == b[it].toByte() }
    return when {
        at(0x50, 0x4b, 0x03, 0x04) || at(0x50, 0x4b, 0x05, 0x06) -> Kind.ZIP
        at(0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00) -> Kind.RAR5
        at(0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00) -> Kind.RAR4
        else -> Kind.OTHER
    }
}
