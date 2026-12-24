package com.tropaai.mobile.ui.components

import androidx.compose.animation.core.FastOutSlowInEasing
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
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

enum class OrbVisualState {
    IDLE,
    LISTENING,
    THINKING,
    EXECUTING,
    SPEAKING,
    OFFLINE,
}

@Composable
fun TropaOrb(
    size: Dp = 132.dp,
    state: OrbVisualState = OrbVisualState.IDLE,
    active: Boolean = false,
) {
    val resolvedState = if (state == OrbVisualState.IDLE && active) OrbVisualState.THINKING else state
    val transition = rememberInfiniteTransition(label = "tropa_orb")

    val durationMs = when (resolvedState) {
        OrbVisualState.LISTENING -> 720
        OrbVisualState.THINKING -> 980
        OrbVisualState.EXECUTING -> 620
        OrbVisualState.SPEAKING -> 520
        OrbVisualState.OFFLINE -> 2800
        OrbVisualState.IDLE -> 2200
    }

    val pulse by transition.animateFloat(
        initialValue = when (resolvedState) {
            OrbVisualState.SPEAKING -> 0.84f
            OrbVisualState.LISTENING -> 0.86f
            OrbVisualState.EXECUTING -> 0.90f
            OrbVisualState.OFFLINE -> 0.90f
            else -> 0.88f
        },
        targetValue = when (resolvedState) {
            OrbVisualState.SPEAKING -> 1.12f
            OrbVisualState.LISTENING -> 1.10f
            OrbVisualState.EXECUTING -> 1.07f
            OrbVisualState.THINKING -> 1.06f
            OrbVisualState.OFFLINE -> 0.95f
            OrbVisualState.IDLE -> 0.98f
        },
        animationSpec = infiniteRepeatable(
            animation = tween(durationMs, easing = FastOutSlowInEasing),
            repeatMode = RepeatMode.Reverse
        ),
        label = "pulse"
    )

    val ringPhase by transition.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(if (resolvedState == OrbVisualState.EXECUTING) 1100 else 1800, easing = LinearEasing),
            repeatMode = RepeatMode.Restart
        ),
        label = "ring"
    )

    val (coreInner, coreMid, coreOuter, glowColor) = when (resolvedState) {
        OrbVisualState.LISTENING -> listOf(
            Color(0xFFFFB4B4), Color(0xFFEF4444), Color(0xFF7F1D1D), Color(0x99EF4444)
        )
        OrbVisualState.THINKING -> listOf(
            Color(0xFFFFD6A5), Color(0xFFF59E0B), Color(0xFF78350F), Color(0x88F59E0B)
        )
        OrbVisualState.EXECUTING -> listOf(
            Color(0xFFA7F3D0), Color(0xFF10B981), Color(0xFF064E3B), Color(0x8810B981)
        )
        OrbVisualState.SPEAKING -> listOf(
            Color(0xFFFFFFFF), Color(0xFFEF4444), Color(0xFF7F1D1D), Color(0xAAFF4D4D)
        )
        OrbVisualState.OFFLINE -> listOf(
            Color(0xFF71717A), Color(0xFF3F3F46), Color(0xFF18181B), Color(0x3371717A)
        )
        OrbVisualState.IDLE -> listOf(
            Color(0xFFFF6B6B), Color(0xFFDC2626), Color(0xFF450A0A), Color(0x77EF4444)
        )
    }

    Canvas(modifier = Modifier.size(size)) {
        val r = this.size.minDimension / 2f

        // Expanding ripple ring during active voice / PC processing states
        if (resolvedState != OrbVisualState.IDLE && resolvedState != OrbVisualState.OFFLINE) {
            drawCircle(
                color = glowColor.copy(alpha = (1f - ringPhase) * 0.65f),
                radius = r * (0.58f + ringPhase * 0.44f),
                style = Stroke(width = 3.dp.toPx() * (1f - ringPhase * 0.5f))
            )
        }

        // Soft outer aura
        drawCircle(
            brush = Brush.radialGradient(
                colors = listOf(glowColor, glowColor.copy(alpha = 0.16f), Color.Transparent),
                radius = r * pulse * 1.12f
            ),
            radius = r * pulse
        )

        // Core animated orb
        drawCircle(
            brush = Brush.radialGradient(
                colors = listOf(coreInner, coreMid, coreOuter),
                radius = r * 0.72f
            ),
            radius = r * 0.58f * pulse
        )
    }
}
