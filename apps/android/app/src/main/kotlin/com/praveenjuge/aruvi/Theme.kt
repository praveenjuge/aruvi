package com.praveenjuge.aruvi

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import com.praveenjuge.aruvi.kit.Tone

private val light = lightColorScheme(
    primary = Color(0xFF2B7A3B), onPrimary = Color.White, primaryContainer = Color(0xFFD3ECD8), onPrimaryContainer = Color(0xFF0B3316),
    secondary = Color(0xFF4F6353), onSecondary = Color.White, secondaryContainer = Color(0xFFD3ECD8), onSecondaryContainer = Color(0xFF0B3316),
    tertiary = Color(0xFF0B7570), onTertiary = Color.White, tertiaryContainer = Color(0xFFCDEBE9), onTertiaryContainer = Color(0xFF00302D),
    background = Color(0xFFF2F3F2), onBackground = Color(0xFF191C19), surface = Color(0xFFF2F3F2), onSurface = Color(0xFF191C19),
    surfaceVariant = Color(0xFFE2E5E2), onSurfaceVariant = Color(0xFF5A615B), surfaceTint = Color(0xFF2B7A3B),
    surfaceBright = Color.White, surfaceDim = Color(0xFFDADCDA), surfaceContainerLowest = Color.White, surfaceContainerLow = Color(0xFFF7F8F7),
    surfaceContainer = Color(0xFFFAFBFA), surfaceContainerHigh = Color.White, surfaceContainerHighest = Color(0xFFE4E7E4),
    outline = Color(0xFF737A74), outlineVariant = Color(0xFFD9DDD9), error = Color(0xFFBA1A1A), onError = Color.White
)

private val dark = darkColorScheme(
    primary = Color(0xFF5FBF72), onPrimary = Color(0xFF04210D), primaryContainer = Color(0xFF1F4A2B), onPrimaryContainer = Color(0xFFD3ECD8),
    secondary = Color(0xFFB4CCB8), onSecondary = Color(0xFF203526), secondaryContainer = Color(0xFF1F4A2B), onSecondaryContainer = Color(0xFFD3ECD8),
    tertiary = Color(0xFF5CC8C0), onTertiary = Color(0xFF003733), tertiaryContainer = Color(0xFF00504B), onTertiaryContainer = Color(0xFFCDEBE9),
    background = Color(0xFF0E100E), onBackground = Color(0xFFE2E4E1), surface = Color(0xFF0E100E), onSurface = Color(0xFFE2E4E1),
    surfaceVariant = Color(0xFF3A403B), onSurfaceVariant = Color(0xFFA9B0AA), surfaceTint = Color(0xFF5FBF72),
    surfaceBright = Color(0xFF353935), surfaceDim = Color(0xFF0E100E), surfaceContainerLowest = Color(0xFF1C1F1C), surfaceContainerLow = Color(0xFF171A17),
    surfaceContainer = Color(0xFF1A1D1A), surfaceContainerHigh = Color(0xFF232723), surfaceContainerHighest = Color(0xFF2E322E),
    outline = Color(0xFF8B928C), outlineVariant = Color(0xFF343A35), error = Color(0xFFFFB4AB), onError = Color(0xFF690005)
)

val LocalIsDark = staticCompositionLocalOf { false }

/** What Material has no name for: white boxes on a light grey page, and the green of what's picked, the same in the dark. */
object Shade {
    val card: Color @Composable get() = MaterialTheme.colorScheme.surfaceContainerLowest
    val paper: Color @Composable get() = if (LocalIsDark.current) MaterialTheme.colorScheme.surface else Color.White
    val selected = Color(0xFF2B7A3B)
    val onSelected = Color.White
}

val Tone.color: Color @Composable get() = if (LocalIsDark.current) when (this) {
    Tone.Blue -> Color(0xFF82B1FF); Tone.Violet -> Color(0xFFBB9DF7); Tone.Amber -> Color(0xFFE6B35A)
    Tone.Teal -> Color(0xFF5CC8C0); Tone.Rose -> Color(0xFFF58FA8); Tone.Orange -> Color(0xFFF2A06B)
} else when (this) {
    Tone.Blue -> Color(0xFF2563C9); Tone.Violet -> Color(0xFF7444C8); Tone.Amber -> Color(0xFF8F5B00)
    Tone.Teal -> Color(0xFF0B7570); Tone.Rose -> Color(0xFFBF3558); Tone.Orange -> Color(0xFFB04A0B)
}

@Composable fun AruviTheme(isDark: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    androidx.compose.runtime.CompositionLocalProvider(LocalIsDark provides isDark) {
        MaterialTheme(colorScheme = if (isDark) dark else light, content = content)
    }
}
