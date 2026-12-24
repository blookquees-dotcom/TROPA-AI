package com.tropaai.mobile.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

val TropaBlack = Color(0xFF050505)
val TropaSurface = Color(0xFF0E0E10)
val TropaSurfaceBorder = Color(0xFF27272A)
val TropaRed = Color(0xFFDC2626)
val TropaRedGlow = Color(0xFFEF4444)
val TropaGreen = Color(0xFF10B981)
val TropaAmber = Color(0xFFF59E0B)
val TropaMuted = Color(0xFFA1A1AA)

private val TropaDarkColors = darkColorScheme(
    primary = TropaRed,
    onPrimary = Color.White,
    background = TropaBlack,
    onBackground = Color.White,
    surface = TropaSurface,
    onSurface = Color.White,
    surfaceVariant = Color(0xFF18181B),
    onSurfaceVariant = TropaMuted,
    error = Color(0xFFF43F5E),
)

@Composable
fun TropaTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = TropaDarkColors,
        content = content
    )
}
