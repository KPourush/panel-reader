package io.github.kpourush.panelreader.ui

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import io.github.kpourush.panelreader.data.Comic
import io.github.kpourush.panelreader.data.STATUS
import kotlinx.coroutines.launch
import java.io.File

@OptIn(ExperimentalMaterial3Api::class, ExperimentalFoundationApi::class)
@Composable
fun SeriesScreen(app: App, seriesId: String, onBack: () -> Unit, onRead: (String) -> Unit) {
    val scope = rememberCoroutineScope()
    val allSeries by app.dao.seriesFlow().collectAsState(initial = emptyList())
    val allComics by app.dao.comicsFlow().collectAsState(initial = emptyList())
    val s = allSeries.firstOrNull { it.id == seriesId }
    val vols = remember(allComics) { sortVolumes(allComics.filter { it.seriesId == seriesId }) }
    val visible = vols.filter { !it.hidden }
    var expanded by remember { mutableStateOf(false) }
    var confirm by remember { mutableStateOf<Comic?>(null) }
    var showHidden by remember { mutableStateOf(false) }
    val cont = continueVolume(vols)
    fun startOver(id: String) { scope.launch { app.dao.markUnread(id); onRead(id) } }

    Scaffold(topBar = { TopAppBar(title = { Text(s?.title ?: "", maxLines = 1, overflow = TextOverflow.Ellipsis) }, navigationIcon = { TextButton(onClick = onBack) { Text("‹ Back") } }) }) { pad ->
        LazyColumn(Modifier.fillMaxSize().padding(pad), contentPadding = androidx.compose.foundation.layout.PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    AsyncImage(model = coverModel(s, vols), contentDescription = null, contentScale = ContentScale.Crop,
                        modifier = Modifier.width(120.dp).aspectRatio(2f / 3f).clip(RoundedCornerShape(8.dp)).background(MaterialTheme.colorScheme.surfaceVariant))
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(s?.title ?: "", fontWeight = FontWeight.Bold, fontSize = 20.sp, lineHeight = 24.sp)
                        val people = listOfNotNull(s?.author, s?.artist?.takeIf { it != s.author }).joinToString(" · ")
                        if (people.isNotEmpty()) Text(people, fontSize = 14.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        s?.status?.let { STATUS[it] }?.let { Text(it, fontSize = 13.sp, color = MaterialTheme.colorScheme.primary) }
                        s?.genres?.let { Text(it, fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                        Text("${visible.size} volume${if (visible.size == 1) "" else "s"}", fontSize = 13.sp)
                    }
                }
            }
            if (cont != null) item {
                Button(onClick = { if (cont.finished()) startOver(cont.id) else onRead(cont.id) }, modifier = Modifier.fillMaxWidth()) {
                    Text((if (cont.finished()) "Read again: " else if (cont.lastReadAt > 0) "Continue " else "Start ") + cont.title)
                }
            }
            s?.description?.let { d ->
                item {
                    Text(d, fontSize = 14.sp, lineHeight = 21.sp, maxLines = if (expanded) Int.MAX_VALUE else 4, overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.clickable { expanded = !expanded })
                }
            }
            items(if (showHidden) vols else visible, key = { it.id }) { v ->
                Row(
                    Modifier.fillMaxWidth().alpha(if (v.hidden) 0.45f else 1f)
                        .combinedClickable(onClick = { if (v.hidden) scope.launch { app.dao.hide(v.id, false) } else onRead(v.id) }, onLongClick = { if (!v.hidden) confirm = v })
                        .padding(vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    AsyncImage(model = v.cover?.let { File(it) }, contentDescription = null, contentScale = ContentScale.Crop,
                        modifier = Modifier.width(48.dp).aspectRatio(2f / 3f).clip(RoundedCornerShape(4.dp)).background(MaterialTheme.colorScheme.surfaceVariant))
                    Column(Modifier.padding(start = 12.dp).weight(1f)) {
                        Text(v.title, fontWeight = FontWeight.SemiBold)
                        Text(if (v.hidden) "Removed · tap to add back" else progressText(v), fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        if (v.lastReadAt > 0) ProgressLine((v.page + 1f) / v.pageCount)
                    }
                }
            }
            if (vols.any { it.hidden }) item {
                TextButton(onClick = { showHidden = !showHidden }) { Text(if (showHidden) "Hide removed volumes" else "Show ${vols.count { it.hidden }} removed") }
            }
            item { Text("Long-press a volume to mark it read or unread, start it over, or remove it.", fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        }
    }

    confirm?.let { v ->
        AlertDialog(
            onDismissRequest = { confirm = null },
            title = { Text(v.title) },
            text = {
                Column {
                    if (v.lastReadAt > 0) TextButton(onClick = { confirm = null; startOver(v.id) }) { Text("Read from the start") }
                    if (!v.finished()) TextButton(onClick = { confirm = null; scope.launch { app.dao.markRead(v.id, System.currentTimeMillis()) } }) { Text("Mark as read") }
                    if (v.lastReadAt > 0) TextButton(onClick = { confirm = null; scope.launch { app.dao.markUnread(v.id) } }) { Text("Mark as unread") }
                    TextButton(onClick = { confirm = null; scope.launch { app.dao.hide(v.id, true) } }) { Text("Remove from library", color = MaterialTheme.colorScheme.error) }
                    Text("Removing keeps the file in your folder, and you can add it back from this page.", fontSize = 12.sp, modifier = Modifier.padding(start = 12.dp))
                }
            },
            confirmButton = { TextButton(onClick = { confirm = null }) { Text("Cancel") } },
        )
    }
}
