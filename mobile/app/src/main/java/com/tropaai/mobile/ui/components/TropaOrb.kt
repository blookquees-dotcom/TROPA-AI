package com.tropaai.mobile.ui.components

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

@Composable
fun TropaOrb(
    size: Dp = 112.dp,
    active: Boolean = false,
) {
    val transition = rememberInfiniteTransition(label = "orb")
    val pulse by transition.animateFloat(
        initialValue = 0.88f,
        targetValue = if (active) 1.08f else 0.98f,
        animationSpec = infiniteRepeatable(
            animation = tween(if (active) 900 else 2200, easing = LinearEasing),
            repeatMode = RepeatMode.Reverse
        ),
        label = "pulse"
    )

    Canvas(modifier = Modifier.size(size)) {
        val r = this.size.minDimension / 2f
        drawCircle(
            brush = Brush.radialGradient(
                colors = listOf(Color(0x88EF4444), Color(0x22DC2626), Color.Transparent),
                radius = r * pulse * 1.15f
            ),
            radius = r * pulse
        )
        drawCircle(
            brush = Brush.radialGradient(
                colors = listOf(Color(0xFFFF6B6B), Color(0xFFDC2626), Color(0xFF450A0A)),
                radius = r * 0.72f
            ),
            radius = r * 0.62f * pulse
        )
    }
}
