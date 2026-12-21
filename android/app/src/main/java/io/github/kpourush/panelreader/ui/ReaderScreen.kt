package io.github.kpourush.panelreader.ui

import android.view.WindowManager
import androidx.activity.compose.LocalActivity
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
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
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.asImageBitmap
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
import io.github.kpourush.panelreader.detect.quadBounds
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

private class PageView(val page: Int, val image: ImageBitmap, val panels: PagePanels)

class Fit(val s: Float, val tx: Float, val ty: Float)

/** Scale and offset that fit rect r (normalised) of a W x H image into a vw x vh viewport with a margin. */
fun fitTransform(r: QBox, W: Int, H: Int, vw: Float, vh: Float, margin: Float): Fit {
    val rw = max(1e-6, (r.x1 - r.x0) * W).toFloat(); val rh = max(1e-6, (r.y1 - r.y0) * H).toFloat()
    val s = min((vw - 2 * margin) / rw, (vh - 2 * margin) / rh)
    val cx = ((r.x0 + r.x1) / 2 * W).toFloat(); val cy = ((r.y0 + r.y1) / 2 * H).toFloat()
    return Fit(s, vw / 2 - s * cx, vh / 2 - s * cy)
}

private fun kindLabel(p: PagePanels): String = when {
    p.source == Source.OVERRIDE -> "${p.quads.size} panels (edited)"
    p.source == Source.FAILED -> "Detection failed: ${p.error}. Showing the full page."
    p.kind == PageKind.NO_GUTTER -> "No clear gutter found: whole page is one panel."
    p.kind == PageKind.SPLASH -> "Splash page: one panel."
    p.kind == PageKind.EMPTY -> "No panels found: whole page is one panel."
    else -> "${p.quads.size} panels detected"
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
    var fullPage by remember(comicId) { mutableStateOf(false) }
    var chrome by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf(false) }
    var toast by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var endArmed by remember(comicId) { mutableStateOf(false) }
    var seriesTitle by remember { mutableStateOf("") }
    var gen by remember { mutableIntStateOf(0) }
    var viewport by remember { mutableStateOf(IntSize.Zero) }

    fun rtl() = comic?.rtl ?: app.settings.defaultRtl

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
                error = null
                prefetch(p + 1)
            } catch (e: Exception) {
                if (g == gen) error = e.message ?: e.javaClass.simpleName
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
        ctl?.hide(WindowInsetsCompat.Type.systemBars())
        w?.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        onDispose {
            ctl?.show(WindowInsetsCompat.Type.systemBars())
            w?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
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
        val c = comic ?: return; val v = view ?: return
        val n = v.panels.quads.size
        val atLast = v.page == c.pageCount - 1 && (fullPage || panel >= n - 1)
        if (!atLast) endArmed = false
        if (!fullPage && panel < n - 1) { panel++; return }
        if (v.page < c.pageCount - 1) load(v.page + 1, 0) else atEnd()
    }

    fun prev() {
        val v = view ?: return
        endArmed = false
        if (!fullPage && panel > 0) { panel--; return }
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
        fun toggle() { fullPage = !fullPage }
        fun edit() { chrome = false; editing = true }
    })

    // Animated zoom/pan to the current panel (or the whole page).
    val sA = remember { Animatable(1f) }
    val txA = remember { Animatable(0f) }
    val tyA = remember { Animatable(0f) }
    var shownPage by remember(comicId) { mutableIntStateOf(-1) }
    val margin = with(density) { 10.dp.toPx() }
    val v0 = view
    val target = if (v0 == null || viewport == IntSize.Zero) null else {
        val r = if (fullPage || v0.panels.quads.isEmpty()) QBox(0.0, 0.0, 1.0, 1.0) else quadBounds(v0.panels.quads[panel.coerceIn(0, v0.panels.quads.size - 1)])
        fitTransform(r, v0.image.width, v0.image.height, viewport.width.toFloat(), viewport.height.toFloat(), margin)
    }
    LaunchedEffect(target?.s, target?.tx, target?.ty) {
        val t = target ?: return@LaunchedEffect
        val page = view?.page ?: return@LaunchedEffect
        if (page != shownPage) {
            sA.snapTo(t.s); txA.snapTo(t.tx); tyA.snapTo(t.ty); shownPage = page
        } else {
            val spec = tween<Float>(320)
            launch { sA.animateTo(t.s, spec) }
            launch { txA.animateTo(t.tx, spec) }
            launch { tyA.animateTo(t.ty, spec) }
        }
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
                image = v.image, initial = v.panels.quads,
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
            },
        ) {
            if (v == null) return@Canvas
            translate(txA.value, tyA.value) {
                scale(sA.value, sA.value, pivot = Offset.Zero) {
                    drawImage(v.image, dstOffset = IntOffset.Zero, dstSize = IntSize(v.image.width, v.image.height), filterQuality = FilterQuality.High)
                }
            }
            val qs = v.panels.quads
            if (!fullPage && qs.size > 1) {
                val q = qs[panel.coerceIn(0, qs.size - 1)]
                val path = Path().apply {
                    fillType = PathFillType.EvenOdd
                    addRect(Rect(0f, 0f, size.width, size.height))
                    q.forEachIndexed { i, p ->
                        val x = txA.value + sA.value * (p.x * v.image.width).toFloat()
                        val y = tyA.value + sA.value * (p.y * v.image.height).toFloat()
                        if (i == 0) moveTo(x, y) else lineTo(x, y)
                    }
                    close()
                }
                drawPath(path, Color.Black.copy(alpha = 0.85f))
            }
        }
        if (v == null && error == null) CircularProgressIndicator(Modifier.align(Alignment.Center))
        error?.let {
            Column(Modifier.align(Alignment.Center).padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Text(it, color = Color.White, fontSize = 15.sp)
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
                Text(kindLabel(v.panels), color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 13.sp)
                if (c.pageCount > 1) Slider(
                    value = slide, valueRange = 0f..(c.pageCount - 1).toFloat(),
                    onValueChange = { slide = it },
                    onValueChangeFinished = { endArmed = false; load(slide.toInt(), 0) },
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = {
                        val nr = !rtl()
                        comic = c.copy(rtl = nr)
                        scope.launch { app.dao.direction(c.id, nr); load(v.page, 0) }
                    }) { Text(if (rtl()) "Right to left" else "Left to right", fontSize = 13.sp) }
                    OutlinedButton(onClick = { fullPage = !fullPage }) { Text(if (fullPage) "Panels" else "Full page", fontSize = 13.sp) }
                    OutlinedButton(onClick = { chrome = false; editing = true }) { Text("Edit", fontSize = 13.sp) }
                }
            }
        }
    }
}
