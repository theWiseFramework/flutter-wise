package com.lewiseman.flutter_wise

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

// The blues and the green of the owl in the logo.
private val Light = lightColorScheme(
    primary = Color(0xFF0A49BF),
    onPrimary = Color.White,
    secondaryContainer = Color(0xFFD5E5FF),
    onSecondaryContainer = Color(0xFF07265F),
    tertiary = Color(0xFF12936F),
    background = Color(0xFFF3F7FE),
    onBackground = Color(0xFF0E1A30),
    surface = Color(0xFFF3F7FE),
    onSurface = Color(0xFF0E1A30),
    onSurfaceVariant = Color(0xFF4B5A75),
    surfaceContainerHigh = Color(0xFFFFFFFF),
    surfaceVariant = Color(0xFFDDE6F5),
    outline = Color(0xFF8492AC),
    outlineVariant = Color(0xFFC9D5E8),
)

private val Dark = darkColorScheme(
    primary = Color(0xFF7CC0FF),
    onPrimary = Color(0xFF04234F),
    secondaryContainer = Color(0xFF1B3A6B),
    onSecondaryContainer = Color(0xFFD9E7FF),
    tertiary = Color(0xFF5CD0A0),
    background = Color(0xFF0B1220),
    onBackground = Color(0xFFE6EDFA),
    surface = Color(0xFF0B1220),
    onSurface = Color(0xFFE6EDFA),
    onSurfaceVariant = Color(0xFFA5B3CC),
    surfaceContainerHigh = Color(0xFF182338),
    surfaceVariant = Color(0xFF22304A),
    outline = Color(0xFF6B7A96),
    outlineVariant = Color(0xFF2C3A55),
)

@Composable
fun HelperTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = if (isSystemInDarkTheme()) Dark else Light, content = content)
}
