package com.lewiseman.flutter_wise

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ColorMatrix
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/**
 * The logo, awake and in colour while debugging is on. The ring is the time left
 * until it turns off. The text next to it says the same, so it's hidden from
 * screen readers.
 */
@Composable
fun Owl(awake: Boolean, busy: Boolean, timeLeft: Float, size: Dp) {
    val colors = MaterialTheme.colorScheme
    val colour by animateFloatAsState(if (awake) 1f else 0f, label = "colour")
    val left by animateFloatAsState(if (awake) timeLeft else 0f, label = "time left")
    // Always light when awake: the blue of the owl needs it in the dark theme.
    val disc by animateColorAsState(
        if (awake) Color(0xFFEAF3FF) else colors.surfaceVariant,
        label = "disc",
    )

    Box(Modifier.size(size).clearAndSetSemantics {}, Alignment.Center) {
        val ring = Modifier.fillMaxSize()
        if (busy) {
            CircularProgressIndicator(
                ring,
                color = colors.primary,
                trackColor = colors.outlineVariant,
                strokeWidth = RING,
                strokeCap = StrokeCap.Round,
            )
        } else {
            CircularProgressIndicator(
                progress = { left },
                modifier = ring,
                color = colors.tertiary,
                trackColor = colors.outlineVariant,
                strokeWidth = RING,
                strokeCap = StrokeCap.Round,
                gapSize = 0.dp,
            )
        }
        Box(
            Modifier.fillMaxSize().padding(RING * 2.4f).background(disc, CircleShape),
            Alignment.Center,
        ) {
            Image(
                painterResource(R.drawable.logo),
                contentDescription = null,
                modifier = Modifier.size(size * 0.56f).alpha(0.65f + 0.35f * colour),
                colorFilter = ColorFilter.colorMatrix(
                    ColorMatrix().apply { setToSaturation(colour) },
                ),
            )
        }
    }
}

private val RING = 6.dp
