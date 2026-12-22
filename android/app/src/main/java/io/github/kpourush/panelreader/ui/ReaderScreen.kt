package io.github.kpourush.panelreader.ui

import android.view.WindowManager
import androidx.activity.compose.LocalActivity
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.geometry.lerp
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.util.lerp
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import io.github.kpourush.panelreader.archive.ComicSource
import io.github.kpourush.panelreader.data.Comic
import io.github.kpourush.panelreader.data.PagePanels
import io.github.kpourush.panelreader.data.Source
import io.github.kpourush.panelreader.data.decodePage
import io.github.kpourush.panelreader.detect.Box as QBox
import io.github.kpourush.panelreader.detect.PageKind
import io.github.kpourush.panelreader.detect.Screen
import io.github.kpourush.panelreader.detect.Stop
import io.github.kpourush.panelreader.detect.assignText
import io.github.kpourush.panelreader.detect.layoutPanel
import io.github.kpourush.panelreader.detect.quadBounds
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt

private class PageView(val page: Int, val image: ImageBitmap, val panels: PagePanels)

private const val MOVE_MS = 650
private const val PAGE_FADE_MS = 350
private const val TEXT_FADE_MS = 200
private val Glide = CubicBezierEasing(0.45f, 0f, 0.15f, 1f)

/** What the reader looks at: scale, the page point (px) in the middle of the screen, the lit quad (normalised) and the dimming around it. */
private data class Camera(val s: Float, val cx: Float, val cy: Float, val quad: List<Offset>, val dim: Float)

private val WHOLE = listOf(Offset(0f, 0f), Offset(1f, 0f), Offset(1f, 1f), Offset(0f, 1f))

private fun between(a: Camera, b: Camera, t: Float) = Camera(
    a.s * (b.s / a.s).pow(t), lerp(a.cx, b.cx, t), lerp(a.cy, b.cy, t),
    a.quad.zip(b.quad) { p, q -> lerp(p, q, t) }, lerp(a.dim, b.dim, t),
)

/** Camera for a stop on a W x H image in a vw x vh viewport. */
private fun camera(s: Stop, W: Int, H: Int, vw: Int, vh: Int, quad: List<Offset>, dim: Float) = Camera(
    s.scale.toFloat(), ((s.view.x0 + s.view.x1) / 2 * W + (vw / 2.0 - s.cx) / s.scale).toFloat(), ((s.view.y0 + s.view.y1) / 2 * H + (vh / 2.0 - s.cy) / s.scale).toFloat(), quad, dim,
)

/** The panel's lettering, enlarged, on black. Moves along with a pinch zoom. */
private fun DrawScope.drawText(v: PageView, stop: Stop, alpha: Float, zoom: Float, pan: Offset, corner: Float) {
    val b = stop.box ?: return
    if (alpha <= 0f) return
    drawContext.canvas.saveLayer(Rect(Offset.Zero, size), Paint().apply { this.alpha = alpha })
    translate(pan.x, pan.y) {
        scale(zoom, zoom, pivot = Offset.Zero) {
            drawRect(Color.Black, Offset(b.x0.toFloat(), b.y0.toFloat()), Size((b.x1 - b.x0).toFloat(), (b.y1 - b.y0).toFloat()))
            for ((from, to) in stop.text) {
                val s = ((to.x1 - to.x0) / ((from.x1 - from.x0) * v.image.width)).toFloat()
                val frame = Rect(to.x0.toFloat(), to.y0.toFloat(), to.x1.toFloat(), to.y1.toFloat())
                clipPath(Path().apply { addRoundRect(RoundRect(frame, CornerRadius(corner))) }) {
                    translate(frame.left - s * (from.x0 * v.image.width).toFloat(), frame.top - s * (from.y0 * v.image.height).toFloat()) {
                        scale(s, s, pivot = Offset.Zero) {
                            drawImage(v.image, dstOffset = IntOffset.Zero, dstSize = IntSize(v.image.width, v.image.height), filterQuality = FilterQuality.High)
                        }
                    }
                }
            }
        }
    }
    drawContext.canvas.restore()
}

private fun DrawScope.drawPage(v: PageView, cam: Camera, zoom: Float, pan: Offset) {
    val s = cam.s * zoom
    val tx = (size.width / 2 - cam.s * cam.cx) * zoom + pan.x
    val ty = (size.height / 2 - cam.s * cam.cy) * zoom + pan.y
    translate(tx, ty) {
        scale(s, s, pivot = Offset.Zero) {
            drawImage(v.image, dstOffset = IntOffset.Zero, dstSize = IntSize(v.image.width, v.image.height), filterQuality = FilterQuality.High)
        }
    }
    if (cam.dim <= 0f) return
    val path = Path().apply {
        fillType = PathFillType.EvenOdd
        addRect(Rect(0f, 0f, size.width, size.height))
        cam.quad.forEachIndexed { i, p ->
            val x = tx + s * p.x * v.image.width
            val y = ty + s * p.y * v.image.height
            if (i == 0) moveTo(x, y) else lineTo(x, y)
        }
        close()
    }
    drawPath(path, Color.Black.copy(alpha = cam.dim))
}

private fun count(p: PagePanels) = if (p.quads.size == 1) "1 panel" else "${p.quads.size} panels"

private fun kindLabel(p: PagePanels): String = when {
    p.source == Source.OVERRIDE -> count(p) + " (edited)"
    p.source == Source.FAILED -> "Detection failed: ${p.error}. Showing the full page."
    p.kind == PageKind.NO_GUTTER -> "No clear gutter found: whole page is one panel."
    p.kind == PageKind.SPLASH -> "Splash page: one panel."
    p.kind == PageKind.EMPTY -> "No panels found: whole page is one panel."
    else -> count(p) + " detected"
}

@Composable
fun ReaderScreen(app: App, comicId: String, onBack: () -> Unit, onOpen: (String) -> Unit) {
    val scope = rememberCoroutineScope()
    val density = LocalDensity.current
    var comic by remember(comicId) { mutableStateOf<Comic?>(null) }
    val holder = remember(comicId) { arrayOfNulls<ComicSource>(1) }
    val cache = remember(comicId) { HashMap<Int, ImageBitmap>() }
    var view by remember(comicId) { mutableStateOf<PageView?>(null) }
    var panel by remember(comicId) { mutableIntStateOf(0) }
    /** Step within the panel; -1 = the last one. */
    var stop by remember(comicId) { mutableIntStateOf(0) }
    var fullPage by remember(comicId) { mutableStateOf(false) }
    var chrome by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf(false) }
    var toast by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var around by remember { mutableStateOf(app.settings.surroundings) }
    var textSize by remember { mutableStateOf(app.settings.textSize) }
    var endArmed by remember(comicId) { mutableStateOf(false) }
    var seriesTitle by remember { mutableStateOf("") }
    /** Page that could not be shown; next/previous step over it. */
    var bad by remember(comicId) { mutableStateOf<Int?>(null) }
    // Pinch zoom on top of the fitted view: screen = zoom * fitted + pan.
    var zoom by remember { mutableFloatStateOf(1f) }
    var pan by remember { mutableStateOf(Offset.Zero) }
    var settle by remember { mutableIntStateOf(0) }
    var gen by remember { mutableIntStateOf(0) }
    var viewport by remember { mutableStateOf(IntSize.Zero) }

    fun rtl() = comic?.rtl ?: app.settings.defaultRtl

    // How the current panel is shown: one or more stops, with its lettering enlarged where it would be too small.
    val texts by remember(comicId) { derivedStateOf { view?.panels?.let { assignText(it.quads, it.text) } ?: emptyList() } }
    val stops by remember(comicId, density) {
        derivedStateOf {
            val v = view; val q = v?.panels?.quads?.getOrNull(panel)
            if (q == null || viewport == IntSize.Zero) emptyList() else {
                val screen = with(density) { Screen(viewport.width.toDouble(), viewport.height.toDouble(), (textSize.dp * fontScale * this.density).toDouble(), 8.dp.toPx().toDouble()) }
                layoutPanel(quadBounds(q), texts.getOrElse(panel) { emptyList() }, v.image.width.toDouble(), v.image.height.toDouble(), screen, rtl())
            }
        }
    }
    fun at() = if (stop < 0) stops.size - 1 else min(stop, stops.size - 1)

    fun flash(msg: String) {
        toast = msg
        scope.launch { delay(2500); if (toast == msg) toast = null }
    }

    suspend fun image(src: ComicSource, p: Int, bytes: ByteArray? = null): ImageBitmap =
        cache[p] ?: withContext(Dispatchers.IO) {
            decodePage(bytes ?: src.read(p), 4096)?.asImageBitmap() ?: throw IllegalStateException("page ${p + 1} can't be decoded")
        }

    fun prefetch(p: Int) {
        val c = comic ?: return; val src = holder[0] ?: return
        if (p < 0 || p >= c.pageCount || cache.containsKey(p)) return
        scope.launch {
            runCatching {
                val bytes = withContext(Dispatchers.IO) { src.read(p) }
                cache[p] = image(src, p, bytes)
                app.panels.get(c, p, rtl()) { bytes }
            }
        }
    }

    /** Show page p at panel `want` (-1 = last panel). */
    fun load(p: Int, want: Int) {
        val c = comic ?: return; val src = holder[0] ?: return
        val g = ++gen
        scope.launch {
            try {
                var bytes: ByteArray? = null
                val img = cache[p] ?: run { bytes = withContext(Dispatchers.IO) { src.read(p) }; image(src, p, bytes) }
                val pp = app.panels.get(c, p, rtl()) { bytes ?: src.read(it) }
                if (g != gen) return@launch
                cache.keys.retainAll { abs(it - p) <= 1 }
                cache[p] = img
                view = PageView(p, img, pp)
                panel = if (want < 0) pp.quads.size - 1 else want.coerceIn(0, max(0, pp.quads.size - 1))
                stop = if (want < 0) -1 else 0
                error = null; bad = null
                prefetch(p + 1)
            } catch (e: Exception) {
                if (g == gen) { view = null; bad = p; error = "Page ${p + 1} can't be shown: ${e.message ?: e.javaClass.simpleName}" }
            }
        }
    }

    LaunchedEffect(comicId) {
        val c = app.dao.comic(comicId) ?: run { error = "This volume is no longer in the library."; return@LaunchedEffect }
        seriesTitle = app.dao.series(c.seriesId)?.title ?: ""
        comic = c
        fullPage = c.fullPage
        holder[0] = ComicSource(app.context, c)
        load(c.page.coerceIn(0, c.pageCount - 1), c.panel)
    }
    DisposableEffect(comicId) { onDispose { holder[0]?.close() } }

    // Save progress on every move.
    LaunchedEffect(view?.page, panel, fullPage) {
        val v = view ?: return@LaunchedEffect
        app.dao.progress(comicId, v.page, panel, fullPage, System.currentTimeMillis())
    }

    // Fullscreen, screen stays on while reading.
    val activity = LocalActivity.current
    DisposableEffect(Unit) {
        val w = activity?.window
        val ctl = w?.let { WindowCompat.getInsetsController(it, it.decorView) }
        ctl?.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        w?.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        onDispose {
            ctl?.show(WindowInsetsCompat.Type.systemBars())
            w?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

    // The menu brings the system's own bars along: back, home and recent apps stay in reach while it is open.
    LaunchedEffect(chrome) {
        val w = activity?.window ?: return@LaunchedEffect
        val ctl = WindowCompat.getInsetsController(w, w.decorView)
        if (chrome) ctl.show(WindowInsetsCompat.Type.systemBars()) else ctl.hide(WindowInsetsCompat.Type.systemBars())
    }

    fun atEnd() {
        val c = comic ?: return
        scope.launch {
            val vols = sortVolumes(app.dao.volumes(c.seriesId).filter { !it.hidden })
            val next = vols.getOrNull(vols.indexOfFirst { it.id == c.id } + 1)
            if (!endArmed) {
                endArmed = true
                flash(if (next != null) "End of ${c.title}. Tap again for ${next.title}." else "End of the series.")
            } else if (next != null) {
                onOpen(next.id)
            }
        }
    }

    fun next() {
        val c = comic ?: return
        bad?.let { if (it < c.pageCount - 1) load(it + 1, 0) else atEnd(); return }
        val v = view ?: return
        val n = v.panels.quads.size
        val atLast = v.page == c.pageCount - 1 && (fullPage || (panel >= n - 1 && at() >= stops.size - 1))
        if (!atLast) endArmed = false
        if (!fullPage && at() < stops.size - 1) { stop = at() + 1; return }
        if (!fullPage && panel < n - 1) { panel++; stop = 0; return }
        if (v.page < c.pageCount - 1) load(v.page + 1, 0) else atEnd()
    }

    fun prev() {
        endArmed = false
        bad?.let { if (it > 0) load(it - 1, if (fullPage) 0 else -1); return }
        val v = view ?: return
        if (!fullPage && at() > 0) { stop = at() - 1; return }
        if (!fullPage && panel > 0) { panel--; stop = -1; return }
        if (v.page > 0) load(v.page - 1, if (fullPage) 0 else -1) else flash("First page")
    }

    val actions by rememberUpdatedState(object {
        fun tap(x: Float) {
            val w = viewport.width.toFloat()
            when {
                x < w * 0.33f -> if (rtl()) next() else prev()
                x > w * 0.67f -> if (rtl()) prev() else next()
                else -> chrome = !chrome
            }
        }
        fun fwd() = next()
        fun back() = prev()
        fun toggle() { if (zoom > 1f) settle++ else fullPage = !fullPage }
        fun move(centroid: Offset, by: Offset, factor: Float) {
            if (view == null) return
            val z = (zoom * factor).coerceIn(1f, 6f)
            val p = centroid + by - (centroid - pan) * (z / zoom)
            zoom = z
            pan = Offset(p.x.coerceIn(-(z - 1) * viewport.width, 0f), p.y.coerceIn(-(z - 1) * viewport.height, 0f))
        }
        fun edit() { if (view != null) { chrome = false; editing = true } }
    })

    // One camera move per step: position, zoom and the lit area glide together. New pages fade in.
    // Drawing uses `shown` and the camera only, so nothing is ever drawn with a stale position.
    var shown by remember(comicId) { mutableStateOf<PageView?>(null) }
    var leaving by remember(comicId) { mutableStateOf<Pair<PageView, Camera>?>(null) }
    var from by remember(comicId) { mutableStateOf<Camera?>(null) }
    var to by remember(comicId) { mutableStateOf<Camera?>(null) }
    val t = remember(comicId) { Animatable(1f) }
    val fade = remember(comicId) { Animatable(1f) }
    /** Enlarged lettering on the screen; fades in once the camera has arrived. */
    var lettering by remember(comicId) { mutableStateOf<Stop?>(null) }
    val textFade = remember(comicId) { Animatable(0f) }
    val v0 = view
    val vw = viewport.width; val vh = viewport.height
    val goalStop = when {
        v0 == null || viewport == IntSize.Zero -> null
        fullPage || stops.isEmpty() -> Stop(QBox(0.0, 0.0, 1.0, 1.0), min(vw / v0.image.width.toDouble(), vh / v0.image.height.toDouble()), vw / 2.0, vh / 2.0)
        else -> stops[at()]
    }
    val target = if (v0 == null || goalStop == null) null else {
        val qs = v0.panels.quads
        val q = if (fullPage || qs.isEmpty()) null else qs[panel.coerceIn(0, qs.size - 1)]
        val lit = q?.takeIf { it.size == 4 && (qs.size > 1 || quadBounds(it) != QBox(0.0, 0.0, 1.0, 1.0)) }?.map { Offset(it.x.toFloat(), it.y.toFloat()) }
        camera(goalStop, v0.image.width, v0.image.height, vw, vh, lit ?: WHOLE, if (lit == null) 0f else around.dim)
    }
    LaunchedEffect(target, goalStop, v0, settle) {
        val goal = target ?: return@LaunchedEffect
        val a = from; val b = to; val old = shown
        // Where the camera is right now, with any pinch zoom folded in.
        val now = if (a == null || b == null) goal else between(a, b, t.value).let { c ->
            val s = c.s * zoom
            c.copy(
                s = s,
                cx = c.cx + (viewport.width / 2f * (1 - zoom) - pan.x) / s,
                cy = c.cy + (viewport.height / 2f * (1 - zoom) - pan.y) / s,
            )
        }
        val still = b == goal && t.value == 1f && zoom == 1f && pan == Offset.Zero
        zoom = 1f; pan = Offset.Zero
        if (old == null || old.page != v0?.page) {
            t.snapTo(1f); fade.snapTo(0f); textFade.snapTo(0f)
            lettering = null
            leaving = old?.let { it to now }
            from = goal; to = goal; shown = v0
            if (goalStop?.box != null) delay(PAGE_FADE_MS.toLong())
        } else if (still) {
            // Only the lettering changes: the next part of a long text.
            from = goal; to = goal; shown = v0
            textFade.animateTo(0f, tween(TEXT_FADE_MS / 2))
        } else {
            launch { textFade.animateTo(0f, tween(TEXT_FADE_MS / 2)) }
            t.snapTo(0f)
            from = now; to = goal; shown = v0
            t.animateTo(1f, tween(MOVE_MS, easing = Glide))
        }
        lettering = goalStop
        if (goalStop?.box != null) textFade.animateTo(1f, tween(TEXT_FADE_MS))
    }
    LaunchedEffect(shown?.page) {
        if (shown == null) return@LaunchedEffect
        fade.animateTo(1f, tween(PAGE_FADE_MS))
        leaving = null
    }

    val focus = remember { FocusRequester() }
    LaunchedEffect(editing) { if (!editing) runCatching { focus.requestFocus() } }

    Box(
        Modifier.fillMaxSize().background(Color.Black)
            .onSizeChanged { viewport = it }
            .focusRequester(focus).focusable()
            .onKeyEvent { e ->
                if (editing || e.type != KeyEventType.KeyDown) return@onKeyEvent false
                when (e.key) {
                    Key.VolumeDown, Key.Spacebar, Key.PageDown -> { actions.fwd(); true }
                    Key.VolumeUp, Key.PageUp -> { actions.back(); true }
                    Key.DirectionRight -> { actions.tap(viewport.width.toFloat()); true }
                    Key.DirectionLeft -> { actions.tap(0f); true }
                    else -> false
                }
            },
    ) {
        val v = view
        if (v != null && editing) {
            Editor(
                image = v.image, initial = v.panels.quads, rtl = rtl(), edited = v.panels.source == Source.OVERRIDE,
                onCancel = { editing = false },
                onSave = { qs -> scope.launch { app.panels.save(comicId, v.page, qs); editing = false; load(v.page, 0) } },
                onReset = { scope.launch { app.panels.reset(comicId, v.page); editing = false; load(v.page, 0); flash("Page reset to detected panels") } },
            )
            return@Box
        }
        Canvas(
            Modifier.fillMaxSize().pointerInput(Unit) {
                detectTapGestures(
                    onTap = { actions.tap(it.x) },
                    onDoubleTap = { actions.toggle() },
                    onLongPress = { actions.edit() },
                )
            }.pointerInput(Unit) {
                // Pinch to zoom, drag while zoomed, swipe to turn. Runs before the tap detector and
                // consumes what it uses, so a pinch or drag never also counts as a tap.
                awaitEachGesture {
                    awaitFirstDown(requireUnconsumed = false)
                    var used = false; var pinched = false; var moved = Offset.Zero
                    while (true) {
                        val e = awaitPointerEvent()
                        val fingers = e.changes.count { it.pressed }
                        val by = e.calculatePan()
                        moved += by
                        if (fingers >= 2) {
                            used = true; pinched = true
                            actions.move(e.calculateCentroid(useCurrent = false), by, e.calculateZoom())
                        } else if (used || moved.getDistance() > viewConfiguration.touchSlop) {
                            used = true
                            if (zoom > 1f && fingers == 1) actions.move(e.calculateCentroid(useCurrent = false), by, 1f)
                        }
                        if (used) e.changes.forEach { it.consume() }
                        if (fingers == 0) break
                    }
                    if (!pinched && zoom == 1f && abs(moved.x) > 48.dp.toPx() && abs(moved.x) > 1.5f * abs(moved.y)) {
                        actions.tap(if (moved.x < 0) viewport.width.toFloat() else 0f)
                    }
                }
            },
        ) {
            val page = shown; val a = from; val b = to
            if (v == null || page == null || a == null || b == null) return@Canvas
            leaving?.let { (p, c) -> drawPage(p, c, 1f, Offset.Zero) }
            val cam = between(a, b, t.value)
            if (fade.value >= 1f) drawPage(page, cam, zoom, pan) else {
                val all = Rect(Offset.Zero, size)
                drawContext.canvas.saveLayer(all, Paint().apply { alpha = fade.value })
                drawRect(Color.Black)
                drawPage(page, cam, zoom, pan)
                drawContext.canvas.restore()
            }
            lettering?.let { drawText(page, it, textFade.value, zoom, pan, 6.dp.toPx()) }
        }
        if (v == null && error == null) CircularProgressIndicator(Modifier.align(Alignment.Center))
        error?.let {
            Column(Modifier.align(Alignment.Center).padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Text(it, color = Color.White, fontSize = 15.sp)
                if (bad != null && (comic?.pageCount ?: 0) > 1) Text("Tap the sides to go to another page.", color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 13.sp)
                TextButton(onClick = onBack) { Text("Back to library") }
            }
        }
        toast?.let {
            Text(
                it, color = Color.White, fontSize = 14.sp,
                modifier = Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = 48.dp)
                    .background(Color(0xE0222222), RoundedCornerShape(18.dp)).padding(horizontal = 16.dp, vertical = 8.dp),
            )
        }
        val c = comic
        AnimatedVisibility(chrome && c != null && v != null, enter = fadeIn(), exit = fadeOut(), modifier = Modifier.align(Alignment.TopCenter)) {
            Row(
                Modifier.fillMaxWidth().background(Color(0xD0101010)).statusBarsPadding().padding(horizontal = 4.dp, vertical = 2.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                TextButton(onClick = onBack) { Text("‹ Back") }
                Text("$seriesTitle · ${c?.title}", color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                Text("${(v?.page ?: 0) + 1} / ${c?.pageCount}", color = Color.White, fontSize = 13.sp, modifier = Modifier.padding(end = 12.dp))
            }
        }
        AnimatedVisibility(chrome && c != null && v != null, enter = fadeIn(), exit = fadeOut(), modifier = Modifier.align(Alignment.BottomCenter)) {
            if (c == null || v == null) return@AnimatedVisibility
            var slide by remember(v.page) { mutableFloatStateOf(v.page.toFloat()) }
            Column(Modifier.fillMaxWidth().background(Color(0xD0101010)).navigationBarsPadding().padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                val at = slide.roundToInt()
                Text(if (at == v.page) kindLabel(v.panels) else "Go to page ${at + 1}", color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 13.sp)
                if (c.pageCount > 1) Slider(
                    value = slide, valueRange = 0f..(c.pageCount - 1).toFloat(),
                    onValueChange = { slide = it },
                    onValueChangeFinished = { endArmed = false; load(slide.roundToInt(), 0) },
                )
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = {
                        val nr = !rtl()
                        comic = c.copy(rtl = nr)
                        scope.launch { app.dao.direction(c.id, nr); load(v.page, 0) }
                    }) { Text(if (rtl()) "Right to left" else "Left to right", fontSize = 13.sp) }
                    OutlinedButton(onClick = { fullPage = !fullPage }) { Text(if (fullPage) "Panels" else "Full page", fontSize = 13.sp) }
                    OutlinedButton(onClick = { chrome = false; editing = true }) { Text("Edit", fontSize = 13.sp) }
                    OutlinedButton(onClick = { around = around.next(); app.settings.surroundings = around }) { Text("Rest of page: ${around.label}", fontSize = 13.sp) }
                    OutlinedButton(onClick = { textSize = textSize.next(); app.settings.textSize = textSize; stop = 0 }) { Text("Enlarge text: ${textSize.label}", fontSize = 13.sp) }
                }
            }
        }
    }
}
