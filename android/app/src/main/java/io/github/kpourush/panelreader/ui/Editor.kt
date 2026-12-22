package io.github.kpourush.panelreader.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.kpourush.panelreader.detect.Pt
import io.github.kpourush.panelreader.detect.Quad
import io.github.kpourush.panelreader.detect.insideQuad
import io.github.kpourush.panelreader.detect.mergeQuads
import io.github.kpourush.panelreader.detect.normaliseQuad
import io.github.kpourush.panelreader.detect.rectQuad

private val COLORS = listOf(Color(0xFFFF5A5A), Color(0xFF3DDC84), Color(0xFF4DA3FF), Color(0xFFFFB020), Color(0xFFC77DFF), Color(0xFF2EE6D6))

private enum class Mode { SELECT, MERGE, ORDER }

private class Fit(val s: Float, val tx: Float, val ty: Float)

/** Scale and offset that show the whole W x H page centred in a vw x vh area with a margin. */
private fun fitPage(W: Int, H: Int, vw: Float, vh: Float, margin: Float): Fit {
    val s = minOf((vw - 2 * margin) / W, (vh - 2 * margin) / H)
    return Fit(s, (vw - s * W) / 2, (vh - s * H) / 2)
}

/** Edit mode: numbered 4-corner panels over the full page. Drag corners; add, delete, merge, reorder. */
@Composable
fun Editor(image: ImageBitmap, initial: List<Quad>, onCancel: () -> Unit, onSave: (List<Quad>) -> Unit, onReset: () -> Unit) {
    val density = LocalDensity.current
    var quads by remember { mutableStateOf(initial) }
    var mode by remember { mutableStateOf(Mode.SELECT) }
    var selected by remember { mutableIntStateOf(-1) }
    var picked by remember { mutableStateOf(listOf<Int>()) }
    var area by remember { mutableStateOf(IntSize.Zero) }
    val measurer = rememberTextMeasurer()

    val fit = if (area == IntSize.Zero) null else fitPage(image.width, image.height, area.width.toFloat(), area.height.toFloat(), with(density) { 12.dp.toPx() })
    fun toScreen(p: Pt): Offset = fit!!.let { Offset(it.tx + it.s * (p.x * image.width).toFloat(), it.ty + it.s * (p.y * image.height).toFloat()) }
    fun toPage(o: Offset): Pt = fit!!.let { Pt(((o.x - it.tx) / it.s / image.width).toDouble(), ((o.y - it.ty) / it.s / image.height).toDouble()) }

    val handleR = with(density) { 10.dp.toPx() }
    val grab = with(density) { 36.dp.toPx() }

    val state by rememberUpdatedState(object {
        var drag: Pair<Int, Int>? = null
        fun hit(o: Offset): Int {
            if (fit == null) return -1
            val p = toPage(o)
            for (i in quads.indices.reversed()) if (insideQuad(quads[i], p.x, p.y)) return i
            return -1
        }
        fun tap(o: Offset) {
            val i = hit(o)
            when (mode) {
                Mode.SELECT -> selected = i
                Mode.MERGE -> if (i >= 0) picked = if (i in picked) picked - i else picked + i
                Mode.ORDER -> if (i >= 0 && i !in picked) {
                    picked = picked + i
                    if (picked.size == quads.size) {
                        quads = picked.map { quads[it] }; picked = emptyList(); mode = Mode.SELECT; selected = -1
                    }
                }
            }
        }
        fun nearestCorner(o: Offset): Pair<Int, Int>? {
            if (fit == null || mode != Mode.SELECT) return null
            var best: Pair<Int, Int>? = null; var bd = grab
            // the selected panel's corners win ties
            val order = quads.indices.sortedBy { if (it == selected) 0 else 1 }
            for (i in order) for (k in 0 until 4) {
                val d = (toScreen(quads[i][k]) - o).getDistance()
                if (d < bd) { bd = d; best = i to k }
            }
            return best
        }
        fun move(qk: Pair<Int, Int>, delta: Offset) {
            val f = fit ?: return
            val (i, k) = qk
            val old = quads[i][k]
            val np = Pt((old.x + delta.x / f.s / image.width).coerceIn(0.0, 1.0), (old.y + delta.y / f.s / image.height).coerceIn(0.0, 1.0))
            quads = quads.mapIndexed { qi, q -> if (qi == i) q.mapIndexed { ki, p -> if (ki == k) np else p } else q }
        }
    })
    val dragState = remember { arrayOfNulls<Pair<Int, Int>>(1) }

    Column(Modifier.fillMaxSize().background(Color(0xFF0B0B0B))) {
        Text(
            when (mode) {
                Mode.SELECT -> if (selected >= 0) "Panel ${selected + 1} selected. Drag any corner to adjust." else "Drag corners to adjust. Tap a panel to select it."
                Mode.MERGE -> "Tap the panels to merge (${picked.size} picked)."
                Mode.ORDER -> "Tap the panels in reading order (${picked.size} of ${quads.size})."
            },
            color = Color.White, fontSize = 14.sp,
            modifier = Modifier.fillMaxWidth().statusBarsPadding().padding(12.dp),
        )
        Box(Modifier.weight(1f).fillMaxWidth().onSizeChanged { area = it }) {
            Canvas(
                Modifier.fillMaxSize()
                    .pointerInput(Unit) { detectTapGestures(onTap = { state.tap(it) }) }
                    .pointerInput(Unit) {
                        detectDragGestures(
                            onDragStart = { dragState[0] = state.nearestCorner(it); dragState[0]?.let { (i, _) -> selected = i } },
                            onDragEnd = { dragState[0] = null },
                            onDragCancel = { dragState[0] = null },
                        ) { change, delta -> dragState[0]?.let { change.consume(); state.move(it, delta) } }
                    },
            ) {
                val f = fit ?: return@Canvas
                drawImage(
                    image, dstOffset = IntOffset(f.tx.toInt(), f.ty.toInt()),
                    dstSize = IntSize((image.width * f.s).toInt(), (image.height * f.s).toInt()), filterQuality = FilterQuality.High,
                )
                quads.forEachIndexed { i, q ->
                    val col = COLORS[i % COLORS.size]
                    val pts = q.map { toScreen(it) }
                    val path = Path().apply { moveTo(pts[0].x, pts[0].y); for (k in 1 until 4) lineTo(pts[k].x, pts[k].y); close() }
                    val active = i == selected || i in picked
                    drawPath(path, col.copy(alpha = if (active) 0.28f else 0.10f))
                    drawPath(path, col, style = Stroke(width = with(density) { (if (active) 3.dp else 2.dp).toPx() }))
                    if (mode == Mode.SELECT) for (p in pts) {
                        drawCircle(Color.White, handleR, p)
                        drawCircle(col, handleR * 0.6f, p)
                    }
                    val c = Offset(pts.map { it.x }.average().toFloat(), pts.map { it.y }.average().toFloat())
                    val label = if (mode == Mode.ORDER) (picked.indexOf(i).takeIf { it >= 0 }?.let { "${it + 1}" } ?: "?") else "${i + 1}"
                    val tl = measurer.measure(label, TextStyle(color = Color.White, fontSize = 16.sp, fontWeight = FontWeight.Bold))
                    drawCircle(Color(0xCC000000), with(density) { 16.dp.toPx() }, c)
                    drawText(tl, topLeft = Offset(c.x - tl.size.width / 2f, c.y - tl.size.height / 2f))
                }
            }
        }
        Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                OutlinedButton(onClick = {
                    quads = quads + listOf(rectQuad(0.3, 0.35, 0.7, 0.65)); selected = quads.size - 1; mode = Mode.SELECT; picked = emptyList()
                }) { Text("Add") }
                OutlinedButton(enabled = mode == Mode.SELECT && selected in quads.indices, onClick = {
                    quads = quads.filterIndexed { i, _ -> i != selected }; selected = -1
                }) { Text("Delete") }
                if (mode == Mode.MERGE) {
                    Button(enabled = picked.size >= 2, onClick = {
                        val merged = mergeQuads(picked.map { quads[it] })
                        val at = picked.min()
                        val rest = quads.filterIndexed { i, _ -> i !in picked || i == at }
                        quads = rest.map { if (it === quads[at]) merged else it }
                        picked = emptyList(); mode = Mode.SELECT; selected = -1
                    }) { Text("Merge ${picked.size}") }
                } else OutlinedButton(enabled = quads.size >= 2, onClick = { mode = Mode.MERGE; picked = emptyList(); selected = -1 }) { Text("Merge") }
                OutlinedButton(enabled = quads.size >= 2, onClick = {
                    mode = if (mode == Mode.ORDER) Mode.SELECT else Mode.ORDER; picked = emptyList(); selected = -1
                }) { Text(if (mode == Mode.ORDER) "Stop" else "Order") }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                OutlinedButton(onClick = onReset) { Text("Reset page") }
                OutlinedButton(onClick = onCancel) { Text("Cancel") }
                Button(onClick = { onSave(quads.map { normaliseQuad(it) }) }, colors = ButtonDefaults.buttonColors(), enabled = quads.isNotEmpty()) { Text("Save") }
            }
        }
    }
}
