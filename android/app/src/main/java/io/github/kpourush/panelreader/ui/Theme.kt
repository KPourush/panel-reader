package io.github.kpourush.panelreader.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

val Accent = Color(0xFFFFB020)

@Composable
fun PanelTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = darkColorScheme(
            primary = Accent, onPrimary = Color(0xFF161616),
            background = Color(0xFF121212), surface = Color(0xFF1C1C1E), surfaceVariant = Color(0xFF2A2A2E),
            onBackground = Color(0xFFF2F2F2), onSurface = Color(0xFFF2F2F2), onSurfaceVariant = Color(0xFFB8B8C0),
            error = Color(0xFFFF6B6B),
        ),
        content = content,
    )
}
