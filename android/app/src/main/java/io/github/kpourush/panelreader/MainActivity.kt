package io.github.kpourush.panelreader

import android.graphics.Color
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import io.github.kpourush.panelreader.ui.App
import io.github.kpourush.panelreader.ui.LibraryScreen
import io.github.kpourush.panelreader.ui.PanelTheme
import io.github.kpourush.panelreader.ui.ReaderScreen
import io.github.kpourush.panelreader.ui.SeriesScreen

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // The app is always dark, so the system bar icons must always be light.
        val bars = SystemBarStyle.dark(Color.TRANSPARENT)
        enableEdgeToEdge(bars, bars)
        val app = App(this)
        setContent {
            PanelTheme {
                // Back stack of routes: "lib", "series:<id>", "read:<id>"
                val saved = rememberSaveable { arrayListOf("lib") }
                val stack = remember { mutableStateListOf<String>().apply { addAll(saved) } }
                fun go(r: String) { stack.add(r); saved.clear(); saved.addAll(stack) }
                fun back() { if (stack.size > 1) stack.removeAt(stack.size - 1); saved.clear(); saved.addAll(stack) }
                fun replace(r: String) { stack[stack.size - 1] = r; saved.clear(); saved.addAll(stack) }
                val top by androidx.compose.runtime.rememberUpdatedState(stack.last())
                BackHandler(enabled = stack.size > 1) { back() }
                when {
                    top.startsWith("series:") -> SeriesScreen(app, top.removePrefix("series:"), onBack = ::back, onRead = { go("read:$it") })
                    top.startsWith("read:") -> ReaderScreen(app, top.removePrefix("read:"), onBack = ::back, onOpen = { replace("read:$it") })
                    else -> LibraryScreen(app, onSeries = { go("series:$it") }, onRead = { go("read:$it") })
                }
            }
        }
    }
}
