package io.github.kpourush.panelreader.ui

import android.content.Intent
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import io.github.kpourush.panelreader.data.Comic
import io.github.kpourush.panelreader.data.ScanResult
import io.github.kpourush.panelreader.data.Series
import kotlinx.coroutines.launch
import java.io.File

class Shelf(val series: Series, val volumes: List<Comic>) {
    val lastRead = volumes.maxOfOrNull { it.lastReadAt } ?: 0L
}

/** Cover for a series: its cover.jpg in the folder, else the first volume's thumbnail. */
fun coverModel(s: Series?, vols: List<Comic>): Any? = s?.coverUri?.let { Uri.parse(it) } ?: sortVolumes(vols).firstOrNull()?.cover?.let { File(it) }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LibraryScreen(app: App, onSeries: (String) -> Unit, onRead: (String) -> Unit) {
    val ctx = app.context
    val scope = rememberCoroutineScope()
    val series by app.dao.seriesFlow().collectAsState(initial = null)
    val comics by app.dao.comicsFlow().collectAsState(initial = null)
    var status by remember { mutableStateOf<String?>(null) }
    var result by remember { mutableStateOf<ScanResult?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var tree by remember { mutableStateOf(app.settings.treeUri) }
    var sortTitle by remember { mutableStateOf(app.settings.sortByTitle) }
    var defaultRtl by remember { mutableStateOf(app.settings.defaultRtl) }
    var around by remember { mutableStateOf(app.settings.surroundings) }
    var textSize by remember { mutableStateOf(app.settings.textSize) }
    var showHidden by remember { mutableStateOf(false) }
    var menu by remember { mutableStateOf(false) }

    val hasAccess = tree != null && ctx.contentResolver.persistedUriPermissions.any { it.uri.toString() == tree && it.isReadPermission }

    fun scan(quiet: Boolean) {
        val t = tree ?: return
        if (status != null) return
        scope.launch {
            status = "Scanning the folder…"
            try {
                val r = app.scanner.scan(Uri.parse(t)) { status = "Reading $it" }
                if (!quiet || r.added + r.updated + r.removed > 0 || r.errors.isNotEmpty()) result = r
            } catch (e: Exception) {
                error = "Can't read the comics folder: ${e.message}. Link it again."
            }
            status = null
        }
    }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
        if (uri != null) {
            ctx.contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
            ctx.contentResolver.persistedUriPermissions.filter { it.uri != uri }.forEach {
                runCatching { ctx.contentResolver.releasePersistableUriPermission(it.uri, Intent.FLAG_GRANT_READ_URI_PERMISSION) }
            }
            app.settings.treeUri = uri.toString()
            tree = uri.toString()
            error = null
            scan(false)
        }
    }

    // Pick up new volumes whenever the library opens; unchanged files cost one directory listing.
    LaunchedEffect(tree) { if (hasAccess) scan(true) }

    val shelf = remember(series, comics, sortTitle, showHidden) {
        val byS = (comics ?: emptyList()).filter { showHidden || !it.hidden }.groupBy { it.seriesId }
        val list = (series ?: emptyList()).mapNotNull { s -> byS[s.id]?.let { Shelf(s, sortVolumes(it)) } }
        if (sortTitle) list.sortedWith { a, b -> a.series.title.compareTo(b.series.title, ignoreCase = true) }
        else list.sortedWith(compareByDescending<Shelf> { it.lastRead }.thenBy { it.series.title.lowercase() })
    }
    val reading = remember(comics) { (comics ?: emptyList()).filter { !it.hidden && it.lastReadAt > 0 && !it.finished() }.maxByOrNull { it.lastReadAt } }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Panel Reader", fontWeight = FontWeight.Bold) },
                actions = {
                    TextButton(onClick = { sortTitle = !sortTitle; app.settings.sortByTitle = sortTitle }) { Text(if (sortTitle) "A–Z" else "Recent") }
                    TextButton(onClick = { menu = true }) { Text("⋮", fontSize = 20.sp) }
                    DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                        DropdownMenuItem(text = { Text(if (hasAccess) "Change comics folder" else "Link comics folder") }, onClick = { menu = false; picker.launch(null) })
                        if (hasAccess) DropdownMenuItem(text = { Text("Rescan folder") }, onClick = { menu = false; scan(false) })
                        DropdownMenuItem(
                            text = { Text("Default reading: " + if (defaultRtl) "right to left (manga)" else "left to right") },
                            onClick = { defaultRtl = !defaultRtl; app.settings.defaultRtl = defaultRtl; menu = false },
                        )
                        DropdownMenuItem(text = { Text("Around the panel: ${around.label}") }, onClick = { around = around.next(); app.settings.surroundings = around })
                        DropdownMenuItem(text = { Text("Enlarge text: ${textSize.label}") }, onClick = { textSize = textSize.next(); app.settings.textSize = textSize })
                        DropdownMenuItem(text = { Text(if (showHidden) "Hide removed volumes" else "Show removed volumes") }, onClick = { showHidden = !showHidden; menu = false })
                    }
                },
            )
        },
    ) { pad ->
        LazyVerticalGrid(
            columns = GridCells.Adaptive(150.dp),
            modifier = Modifier.fillMaxSize().padding(pad),
            contentPadding = PaddingValues(12.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            item(span = { GridItemSpan(maxLineSpan) }) {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (!hasAccess) {
                        Notice(
                            if (tree == null) "Pick your comics folder: one folder per series with cover.jpg, details.json and the CBZ/CBR volumes (Mihon local-source layout). Files are read where they are; nothing is copied."
                            else "Access to the comics folder was lost. Link it again; your progress and panel fixes are kept.",
                        )
                        Button(onClick = { picker.launch(null) }, modifier = Modifier.fillMaxWidth()) { Text(if (tree == null) "Link comics folder" else "Link folder again") }
                    }
                    status?.let { Notice(it) }
                    error?.let { Notice(it, isError = true) { error = null } }
                    result?.let { r ->
                        val head = listOfNotNull(
                            r.added.takeIf { it > 0 }?.let { "Added $it" },
                            r.updated.takeIf { it > 0 }?.let { "updated $it" },
                            r.removed.takeIf { it > 0 }?.let { "$it gone from the folder" },
                        ).joinToString(", ").ifEmpty { "Nothing new in the folder" }.replaceFirstChar { it.uppercase() } + "."
                        Notice((listOf(head) + r.errors).joinToString("\n"), isError = r.errors.isNotEmpty()) { result = null }
                    }
                    reading?.let { c ->
                        Surface(shape = RoundedCornerShape(12.dp), color = MaterialTheme.colorScheme.surfaceVariant, modifier = Modifier.fillMaxWidth().clickable { onRead(c.id) }) {
                            Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                                AsyncImage(model = c.cover?.let { File(it) }, contentDescription = null, contentScale = ContentScale.Crop,
                                    modifier = Modifier.width(44.dp).aspectRatio(2f / 3f).clip(RoundedCornerShape(4.dp)))
                                Column(Modifier.padding(start = 12.dp).weight(1f)) {
                                    Text("Continue reading", color = MaterialTheme.colorScheme.primary, fontSize = 13.sp)
                                    Text("${series?.firstOrNull { it.id == c.seriesId }?.title ?: ""} · ${c.title}", maxLines = 1, overflow = TextOverflow.Ellipsis, fontWeight = FontWeight.SemiBold)
                                    Text(progressText(c), fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                }
                            }
                        }
                    }
                    if (comics != null && shelf.isEmpty() && hasAccess && status == null) Notice("No CBZ or CBR volumes found in this folder.")
                }
            }
            items(shelf, key = { it.series.id }) { s -> SeriesCard(s) { onSeries(s.series.id) } }
        }
    }
}

@Composable
fun Notice(text: String, isError: Boolean = false, onDismiss: (() -> Unit)? = null) {
    Surface(
        shape = RoundedCornerShape(10.dp),
        color = if (isError) Color(0xFF3A1E1E) else MaterialTheme.colorScheme.surface,
        modifier = Modifier.fillMaxWidth().let { if (onDismiss != null) it.clickable { onDismiss() } else it },
    ) {
        Column(Modifier.padding(12.dp)) {
            Text(text, fontSize = 14.sp, lineHeight = 20.sp)
            if (onDismiss != null) Text("Tap to dismiss", fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun SeriesCard(s: Shelf, onClick: () -> Unit) {
    val read = s.volumes.count { it.finished() }
    val total = s.volumes.size
    val pages = s.volumes.sumOf { it.pageCount }.coerceAtLeast(1)
    val done = s.volumes.sumOf { if (it.finished()) it.pageCount else if (it.lastReadAt > 0) it.page + 1 else 0 }
    Column(Modifier.clickable(onClick = onClick)) {
        Box {
            AsyncImage(
                model = coverModel(s.series, s.volumes), contentDescription = s.series.title, contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxWidth().aspectRatio(2f / 3f).clip(RoundedCornerShape(8.dp)).background(MaterialTheme.colorScheme.surfaceVariant),
            )
            Text(
                "$total", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = Color(0xFF161616),
                modifier = Modifier.align(Alignment.TopEnd).padding(6.dp).background(Accent, RoundedCornerShape(10.dp)).padding(horizontal = 7.dp, vertical = 1.dp),
            )
        }
        if (done > 0) ProgressLine(done.toFloat() / pages)
        Spacer(Modifier.height(4.dp))
        Text(s.series.title, fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis, fontSize = 14.sp, lineHeight = 18.sp)
        Text(if (read > 0) "$read of $total read" else if (total == 1) "1 volume" else "$total volumes", fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}
