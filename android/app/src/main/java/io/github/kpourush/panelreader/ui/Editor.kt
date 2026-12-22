package io.github.kpourush.panelreader.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.Button
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.kpourush.panelreader.data.detectorImage
import io.github.kpourush.panelreader.detect.Guides
import io.github.kpourush.panelreader.detect.Pt
import io.github.kpourush.panelreader.detect.Quad
import io.github.kpourush.panelreader.detect.addPanel
import io.github.kpourush.panelreader.detect.findGuides
import io.github.kpourush.panelreader.detect.insideQuad
import io.github.kpourush.panelreader.detect.isRect
import io.github.kpourush.panelreader.detect.mergeQuads
import io.github.kpourush.panelreader.detect.normaliseQuad
import io.github.kpourush.panelreader.detect.openSuggestions
import io.github.kpourush.panelreader.detect.orderPanels
import io.github.kpourush.panelreader.detect.panelAt
import io.github.kpourush.panelreader.detect.quadBounds
import io.github.kpourush.panelreader.detect.rectQuad
import io.github.kpourush.panelreader.detect.snap
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlin.math.max
import kotlin.math.min

private val COLORS = listOf(Color(0xFFFF5A5A), Color(0xFF3DDC84), Color(0xFF4DA3FF), Color(0xFFFFB020), Color(0xFFC77DFF), Color(0xFF2EE6D6))

private enum class Mode { SELECT, MERGE, ORDER }

/** The page as shown: scale and offset of the W x H image inside the drawing area. */
private class Fit(val s: Float, val tx: Float, val ty: Float, val W: Int, val H: Int) {
    fun toScreen(p: Pt) = Offset(tx + s * (p.x * W).toFloat(), ty + s * (p.y * H).toFloat())
    fun toPage(o: Offset) = Pt(((o.x - tx) / s / W).toDouble(), ((o.y - ty) / s / H).toDouble())
}

private fun fitPage(W: Int, H: Int, vw: Float, vh: Float, margin: Float): Fit {
    val s = minOf((vw - 2 * margin) / W, (vh - 2 * margin) / H)
    return Fit(s, (vw - s * W) / 2, (vh - s * H) / 2, W, H)
}

/** What a drag is changing. Everything is worked out from the start of the drag, so snapping never sticks. */
private sealed interface Drag {
    class Corner(val i: Int, val k: Int, val base: Quad) : Drag
    /** k: 0 top, 1 right, 2 bottom, 3 left */
    class Edge(val i: Int, val k: Int, val base: Quad) : Drag
    data object New : Drag
}

private const val MIN_SIDE = 0.03

private fun size(q: Quad) = quadBounds(q).let { (it.x1 - it.x0) * (it.y1 - it.y0) }
private fun pageSize(q: Quad) = size(q) > 0.95

private class EditState(initial: List<Quad>, private val rtl: Boolean, edited: Boolean) {
    var quads by mutableStateOf(initial)
    var guides by mutableStateOf<Guides?>(null)
    var mode by mutableStateOf(Mode.SELECT)
    var selected by mutableIntStateOf(-1)
    var picked by mutableStateOf(listOf<Int>())
    var slant by mutableStateOf(false)
    var draft by mutableStateOf<Quad?>(null)
    /** Lines the dragged edges are snapped to right now. */
    var snapX by mutableStateOf<Double?>(null)
    var snapY by mutableStateOf<Double?>(null)
    var history by mutableStateOf(listOf<List<Quad>>())
    val suggestions by derivedStateOf { guides?.let { openSuggestions(it.suggestions, quads) } ?: emptyList() }

    /** The reading order was set by hand: new panels go last instead of being sorted in. */
    private var ownOrder = edited && orderPanels(initial, rtl) != initial
    /** Nothing was detected: the full-page panel is only a stand-in until the first real one. */
    private var standIn = !edited && initial.size == 1 && pageSize(initial[0])

    var fit: Fit? = null
    private var drag: Drag? = null
    private var start = Pt(0.0, 0.0)
    /** Where the finger first touched; the drag detector only reports the point after it has moved a little. */
    var down = Offset.Zero

    fun change(next: List<Quad>, select: Int = -1) {
        history = history + listOf(quads)
        quads = next; selected = select; picked = emptyList(); mode = Mode.SELECT
    }

    fun undo() {
        quads = history.last(); history = history.dropLast(1)
        selected = -1; picked = emptyList(); mode = Mode.SELECT
    }

    fun add(q: Quad) {
        val base = if (standIn) emptyList() else quads
        standIn = false
        val all = addPanel(base, q)
        val sorted = if (ownOrder) all else orderPanels(all, rtl)
        change(sorted, sorted.indexOf(q))
    }

    fun wholePage() { standIn = false; ownOrder = false; change(listOf(rectQuad(0.0, 0.0, 1.0, 1.0))) }

    fun merge() {
        val parts = picked.map { quads[it] }
        val b = quadBounds(parts.flatten())
        val one = if (parts.all(::isRect)) rectQuad(b.x0, b.y0, b.x1, b.y1) else mergeQuads(parts)
        val at = picked.min()
        change(quads.mapIndexedNotNull { i, q -> if (i == at) one else q.takeIf { i !in picked } })
    }

    fun badge(q: Quad, r: Float): Offset = fit!!.toScreen(quadBounds(q).let { Pt(it.x1, it.y0) }) + Offset(-1.4f * r, 1.4f * r)

    fun tap(o: Offset, badgeR: Float) {
        val f = fit ?: return
        if (mode == Mode.SELECT) suggestions.firstOrNull { (badge(it, badgeR) - o).getDistance() < 1.5f * badgeR }?.let { add(it); return }
        val p = f.toPage(o)
        // The smallest panel wins, so an inset can be picked on top of a bigger one.
        val i = quads.indices.filter { insideQuad(quads[it], p.x, p.y) }
            .minByOrNull { size(quads[it]) } ?: -1
        when (mode) {
            Mode.SELECT -> if (i >= 0) selected = if (selected == i) -1 else i
                else if (selected >= 0) selected = -1
                else guides?.let { if (p.x in 0.0..1.0 && p.y in 0.0..1.0) add(panelAt(p.x, p.y, it, quads)) }
            Mode.MERGE -> if (i >= 0) picked = if (i in picked) picked - i else picked + i
            Mode.ORDER -> if (i >= 0 && i !in picked) {
                picked = picked + i
                if (picked.size == quads.size) { ownOrder = true; change(picked.map { quads[it] }) }
            }
        }
    }

    fun dragStart(grab: Float) {
        val o = down
        val f = fit ?: return
        if (mode != Mode.SELECT) return
        // The selected panel first, with a bigger reach.
        for (i in quads.indices.sortedBy { if (it == selected) 0 else 1 }) {
            // Near the page edge people draw; they rarely mean to resize a full-page panel.
            if (i != selected && pageSize(quads[i])) continue
            val reach = if (i == selected) grab else grab * 0.6f
            val c = quads[i].map { f.toScreen(it) }
            val k = (0 until 4).minBy { (c[it] - o).getDistance() }
            val e = (0 until 4).minBy { toSegment(o, c[it], c[(it + 1) % 4]) }
            if ((c[k] - o).getDistance() < reach) { drag = Drag.Corner(i, k, quads[i]); start = quads[i][k] }
            else if (toSegment(o, c[e], c[(e + 1) % 4]) < reach * 0.75f) { drag = Drag.Edge(i, e, quads[i]); start = quads[i][e] }
            else continue
            history = history + listOf(quads)
            selected = i
            return
        }
        drag = Drag.New; start = clamp(f.toPage(o)); selected = -1
    }

    private fun clamp(p: Pt) = Pt(p.x.coerceIn(0.0, 1.0), p.y.coerceIn(0.0, 1.0))

    private fun toSegment(p: Offset, a: Offset, b: Offset): Float {
        val d = b - a; val len = d.getDistanceSquared()
        val t = if (len == 0f) 0f else (((p - a).x * d.x + (p - a).y * d.y) / len).coerceIn(0f, 1f)
        return (p - (a + d * t)).getDistance()
    }

    fun dragTo(finger: Offset, reach: Float) {
        val f = fit ?: return; val d = drag ?: return
        val moved = finger - down
        val raw = clamp(Pt(start.x + moved.x / f.s / f.W, start.y + moved.y / f.s / f.H))
        val rx = (reach / f.s / f.W).toDouble(); val ry = (reach / f.s / f.H).toDouble()
        val self = when (d) { is Drag.Corner -> d.i; is Drag.Edge -> d.i; Drag.New -> -1 }
        val others = (quads.filterIndexed { i, _ -> i != self } + suggestions).map { quadBounds(it) }
        fun sx(x: Double, y0: Double, y1: Double) = snap(x, y0, y1, guides?.xs ?: emptyList(), others.flatMap { listOf(it.x0, it.x1) } + 0.0 + 1.0, rx)
        fun sy(y: Double, x0: Double, x1: Double) = snap(y, x0, x1, guides?.ys ?: emptyList(), others.flatMap { listOf(it.y0, it.y1) } + 0.0 + 1.0, ry)
        snapX = null; snapY = null
        when (d) {
            is Drag.New -> {
                val ax = sx(start.x, start.y, raw.y) ?: start.x; val ay = sy(start.y, start.x, raw.x) ?: start.y
                snapX = sx(raw.x, start.y, raw.y); snapY = sy(raw.y, start.x, raw.x)
                val bx = snapX ?: raw.x; val by = snapY ?: raw.y
                draft = rectQuad(min(ax, bx), min(ay, by), max(ax, bx), max(ay, by))
            }
            is Drag.Corner -> if (slant || !isRect(d.base)) {
                snapX = sx(raw.x, raw.y, raw.y); snapY = sy(raw.y, raw.x, raw.x)
                replace(d.i, d.base.mapIndexed { k, p -> if (k == d.k) Pt(snapX ?: raw.x, snapY ?: raw.y) else p })
            } else {
                val o = d.base[(d.k + 2) % 4]
                snapX = sx(raw.x, o.y, raw.y); snapY = sy(raw.y, o.x, raw.x)
                resize(d.i, d.base, x = snapX ?: raw.x, left = d.k == 0 || d.k == 3, y = snapY ?: raw.y, top = d.k < 2)
            }
            is Drag.Edge -> {
                val b = quadBounds(d.base); val sideways = d.k % 2 == 1
                if (!isRect(d.base)) {
                    val dx = if (sideways) raw.x - start.x else 0.0; val dy = if (sideways) 0.0 else raw.y - start.y
                    replace(d.i, d.base.mapIndexed { k, p -> if (k == d.k || k == (d.k + 1) % 4) clamp(Pt(p.x + dx, p.y + dy)) else p })
                } else if (sideways) {
                    snapX = sx(raw.x, b.y0, b.y1)
                    resize(d.i, d.base, x = snapX ?: raw.x, left = d.k == 3)
                } else {
                    snapY = sy(raw.y, b.x0, b.x1)
                    resize(d.i, d.base, y = snapY ?: raw.y, top = d.k == 0)
                }
            }
        }
    }

    private fun resize(i: Int, base: Quad, x: Double? = null, left: Boolean = false, y: Double? = null, top: Boolean = false) {
        val b = quadBounds(base)
        replace(i, rectQuad(
            if (x != null && left) min(x, b.x1 - MIN_SIDE) else b.x0, if (y != null && top) min(y, b.y1 - MIN_SIDE) else b.y0,
            if (x != null && !left) max(x, b.x0 + MIN_SIDE) else b.x1, if (y != null && !top) max(y, b.y0 + MIN_SIDE) else b.y1,
        ))
    }

    private fun replace(i: Int, q: Quad) { quads = quads.mapIndexed { k, old -> if (k == i) q else old } }

    fun dragEnd(keep: Boolean) {
        val q = draft
        if (drag == Drag.New) {
            if (keep && q != null && q[2].x - q[0].x > MIN_SIDE && q[2].y - q[0].y > MIN_SIDE) add(q)
        } else if (drag != null) {
            if (keep) standIn = false else { quads = history.last(); history = history.dropLast(1) }
        }
        drag = null; draft = null; snapX = null; snapY = null
    }
}

/**
 * Edit mode: the detected panels are already there. Drag edges or corners (they snap to the drawn borders),
 * draw new panels, tap a dashed suggestion's + to add it.
 */
@Composable
fun Editor(image: ImageBitmap, initial: List<Quad>, rtl: Boolean, edited: Boolean, onCancel: () -> Unit, onSave: (List<Quad>) -> Unit, onReset: () -> Unit) {
    val density = LocalDensity.current
    val haptic = LocalHapticFeedback.current
    val e = remember { EditState(initial, rtl, edited) }
    var area by remember { mutableStateOf(IntSize.Zero) }
    val measurer = rememberTextMeasurer()
    LaunchedEffect(image) {
        e.guides = withContext(Dispatchers.Default) { runCatching { findGuides(detectorImage(image.asAndroidBitmap())) }.getOrDefault(Guides.NONE) }
    }
    val fit = if (area == IntSize.Zero) null else fitPage(image.width, image.height, area.width.toFloat(), area.height.toFloat(), with(density) { 14.dp.toPx() })
    e.fit = fit
    val badgeR = with(density) { 14.dp.toPx() }
    val snapped = e.snapX to e.snapY
    LaunchedEffect(snapped) { if (snapped.first != null || snapped.second != null) haptic.performHapticFeedback(HapticFeedbackType.SegmentTick) }

    Column(Modifier.fillMaxSize().background(Color(0xFF0B0B0B))) {
        Text(
            when (e.mode) {
                Mode.SELECT -> when {
                    e.guides == null -> "Looking for panel borders…"
                    e.selected >= 0 -> "Panel ${e.selected + 1}: drag its edges or corners. They snap to the borders."
                    e.suggestions.isNotEmpty() -> "Tap + to add a suggested panel, or drag to draw one."
                    else -> "Tap a panel to change it. Drag to draw a new one, or tap an empty spot to fill it."
                }
                Mode.MERGE -> "Tap the panels to merge (${e.picked.size} picked)."
                Mode.ORDER -> "Tap the panels in reading order (${e.picked.size} of ${e.quads.size})."
            },
            color = Color.White, fontSize = 14.sp, minLines = 2,
            modifier = Modifier.fillMaxWidth().statusBarsPadding().padding(12.dp),
        )
        Box(Modifier.weight(1f).fillMaxWidth().onSizeChanged { area = it }) {
            Canvas(
                Modifier.fillMaxSize()
                    .pointerInput(Unit) { awaitEachGesture { e.down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial).position } }
                    .pointerInput(Unit) { detectTapGestures(onTap = { e.tap(it, 14.dp.toPx()) }) }
                    .pointerInput(Unit) {
                        detectDragGestures(
                            onDragStart = { e.dragStart(40.dp.toPx()) },
                            onDragEnd = { e.dragEnd(true) },
                            onDragCancel = { e.dragEnd(false) },
                        ) { change, _ -> change.consume(); e.dragTo(change.position, 18.dp.toPx()) }
                    },
            ) {
                val f = fit ?: return@Canvas
                drawImage(
                    image, dstOffset = IntOffset(f.tx.toInt(), f.ty.toInt()),
                    dstSize = IntSize((image.width * f.s).toInt(), (image.height * f.s).toInt()), filterQuality = FilterQuality.High,
                )
                fun label(text: String, at: Offset, back: Color) {
                    val tl = measurer.measure(text, TextStyle(color = Color.White, fontSize = 16.sp, fontWeight = FontWeight.Bold))
                    drawCircle(back, badgeR, at)
                    drawText(tl, topLeft = Offset(at.x - tl.size.width / 2f, at.y - tl.size.height / 2f))
                }
                e.quads.forEachIndexed { i, q ->
                    val col = COLORS[i % COLORS.size]
                    val active = i == e.selected || i in e.picked
                    val pts = q.map { f.toScreen(it) }
                    drawPath(outline(pts), col.copy(alpha = if (active) 0.25f else 0.08f))
                    drawPath(outline(pts), col, style = Stroke((if (active) 3.dp else 2.dp).toPx()))
                    if (i == e.selected) for (k in 0 until 4) {
                        handle(pts[k], 9.dp.toPx(), col)
                        handle((pts[k] + pts[(k + 1) % 4]) / 2f, 6.dp.toPx(), col)
                    }
                    val c = Offset(pts.map { it.x }.average().toFloat(), pts.map { it.y }.average().toFloat())
                    label(if (e.mode == Mode.ORDER) (e.picked.indexOf(i).takeIf { it >= 0 }?.let { "${it + 1}" } ?: "?") else "${i + 1}", c, Color(0xCC000000))
                }
                val dash = PathEffect.dashPathEffect(floatArrayOf(8.dp.toPx(), 6.dp.toPx()))
                if (e.mode == Mode.SELECT && e.draft == null) for (q in e.suggestions) {
                    val path = outline(q.map { f.toScreen(it) })
                    drawPath(path, Color.Black, style = Stroke(3.dp.toPx()))
                    drawPath(path, Color.White, style = Stroke(2.dp.toPx(), pathEffect = dash))
                    label("+", e.badge(q, badgeR), Color(0xFF1F7A45))
                }
                e.draft?.let {
                    val path = outline(it.map { p -> f.toScreen(p) })
                    drawPath(path, Color.White.copy(alpha = 0.2f)); drawPath(path, Color.White, style = Stroke(3.dp.toPx()))
                }
                val yellow = Color(0xFFFFE14D)
                e.snapX?.let { drawLine(yellow, f.toScreen(Pt(it, 0.0)), f.toScreen(Pt(it, 1.0)), 1.5.dp.toPx()) }
                e.snapY?.let { drawLine(yellow, f.toScreen(Pt(0.0, it)), f.toScreen(Pt(1.0, it)), 1.5.dp.toPx()) }
            }
        }
        Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(8.dp)) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                OutlinedButton(enabled = e.history.isNotEmpty(), onClick = { e.undo() }) { Text("Undo") }
                OutlinedButton(enabled = e.mode == Mode.SELECT && e.selected in e.quads.indices, onClick = { e.change(e.quads.filterIndexed { i, _ -> i != e.selected }) }) { Text("Delete") }
                if (e.mode == Mode.MERGE && e.picked.size >= 2) Button(onClick = { e.merge() }) { Text("Merge ${e.picked.size}") }
                else OutlinedButton(enabled = e.quads.size >= 2, onClick = { e.mode = if (e.mode == Mode.MERGE) Mode.SELECT else Mode.MERGE; e.picked = emptyList(); e.selected = -1 }) {
                    Text(if (e.mode == Mode.MERGE) "Stop" else "Merge")
                }
                OutlinedButton(enabled = e.quads.size >= 2, onClick = { e.mode = if (e.mode == Mode.ORDER) Mode.SELECT else Mode.ORDER; e.picked = emptyList(); e.selected = -1 }) {
                    Text(if (e.mode == Mode.ORDER) "Stop" else "Order")
                }
                OutlinedButton(onClick = { e.wholePage() }) { Text("Full page") }
                OutlinedButton(onClick = { e.slant = !e.slant }) { Text(if (e.slant) "Corners: free" else "Corners: square") }
            }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                OutlinedButton(onClick = onReset) { Text("Reset page") }
                OutlinedButton(onClick = onCancel) { Text("Cancel") }
                Button(onClick = { onSave(e.quads.map { normaliseQuad(it) }) }, enabled = e.quads.isNotEmpty()) { Text("Save") }
            }
        }
    }
}

private fun outline(p: List<Offset>) = Path().apply { moveTo(p[0].x, p[0].y); for (k in 1 until p.size) lineTo(p[k].x, p[k].y); close() }

private fun DrawScope.handle(at: Offset, r: Float, col: Color) {
    drawCircle(Color.White, r, at)
    drawCircle(col, r * 0.6f, at)
}
