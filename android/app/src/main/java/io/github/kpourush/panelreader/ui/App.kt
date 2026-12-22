package io.github.kpourush.panelreader.ui

import android.content.Context
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import io.github.kpourush.panelreader.data.AppDb
import io.github.kpourush.panelreader.data.Comic
import io.github.kpourush.panelreader.data.Panels
import io.github.kpourush.panelreader.data.Scanner
import io.github.kpourush.panelreader.data.Settings
import io.github.kpourush.panelreader.archive.naturalOrder

/** Everything the screens share. */
class App(ctx: Context) {
    val context: Context = ctx.applicationContext
    val dao = AppDb.get(ctx).dao()
    val settings = Settings(ctx)
    val panels = Panels(dao)
    val scanner = Scanner(ctx)
}

fun sortVolumes(v: List<Comic>) = v.sortedWith { a, b -> naturalOrder.compare(a.title, b.title) }

fun Comic.finished() = lastReadAt > 0 && page >= pageCount - 1

/** Volume to open from a series: the one being read, or the next after a finished one, or the first. */
fun continueVolume(vols: List<Comic>): Comic? {
    val sorted = sortVolumes(vols.filter { !it.hidden })
    val last = sorted.filter { it.lastReadAt > 0 }.maxByOrNull { it.lastReadAt } ?: return sorted.firstOrNull()
    if (!last.finished()) return last
    val i = sorted.indexOf(last)
    return sorted.getOrNull(i + 1) ?: last
}

/** Thin reading-progress line under a cover or volume. */
@Composable
fun ProgressLine(value: Float) = LinearProgressIndicator(
    progress = { value }, modifier = Modifier.fillMaxWidth().padding(top = 4.dp).height(3.dp), gapSize = 0.dp, drawStopIndicator = {},
)

fun progressText(c: Comic): String = when {
    c.lastReadAt == 0L -> "${c.pageCount} pages"
    c.finished() -> "Finished"
    else -> "Page ${c.page + 1} of ${c.pageCount}"
}
