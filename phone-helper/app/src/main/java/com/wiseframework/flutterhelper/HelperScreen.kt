package com.wiseframework.flutterhelper

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

data class Message(val text: String, val isError: Boolean = false)

data class HelperState(
    val on: Boolean = false,
    val allowed: Boolean = true,
    val autoOffHours: Int = 8,
    /** What is happening now, while the buttons are disabled. */
    val busy: String? = null,
    val message: Message? = null,
    /** A computer the user hasn't agreed to connect to yet. */
    val confirm: ComputerLink? = null,
)

private val LightColors = lightColorScheme(primary = Color(0xFF0553B1))
private val DarkColors = darkColorScheme(primary = Color(0xFF9CCBFF), onPrimary = Color(0xFF003258))

@Composable
fun HelperScreen(
    state: HelperState,
    onToggle: () -> Unit,
    onScan: () -> Unit,
    onConfirm: (ComputerLink) -> Unit,
    onDismiss: () -> Unit,
    onAutoOff: (Int) -> Unit,
) {
    MaterialTheme(colorScheme = if (isSystemInDarkTheme()) DarkColors else LightColors) {
        Surface(Modifier.fillMaxSize()) {
            Column(
                modifier = Modifier
                    .safeDrawingPadding()
                    .verticalScroll(rememberScrollState())
                    .padding(24.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Column(
                    modifier = Modifier.widthIn(max = 480.dp).fillMaxWidth(),
                    verticalArrangement = Arrangement.spacedBy(20.dp),
                ) {
                    Text("Flutter Wise Helper", style = MaterialTheme.typography.headlineMedium)
                    if (state.allowed) {
                        Controls(state, onToggle, onScan)
                        AutoOff(state.autoOffHours, onAutoOff)
                    } else {
                        SetUp()
                    }
                }
            }
        }

        state.confirm?.let { link ->
            AlertDialog(
                onDismissRequest = onDismiss,
                title = { Text("Connect to ${link.name}?") },
                text = { Text("This turns on Wireless debugging. Only continue if you just scanned the code in VS Code.") },
                confirmButton = { TextButton({ onConfirm(link) }) { Text("Connect") } },
                dismissButton = { TextButton(onDismiss) { Text("Cancel") } },
            )
        }
    }
}

@Composable
private fun Controls(state: HelperState, onToggle: () -> Unit, onScan: () -> Unit) {
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(20.dp), Arrangement.spacedBy(6.dp)) {
            Text(
                if (state.on) "Wireless debugging is on" else "Wireless debugging is off",
                style = MaterialTheme.typography.titleLarge,
            )
            val message = state.message
            Text(
                state.busy
                    ?: message?.text
                    ?: if (state.on) "Paired computers can connect." else "Nothing can connect over Wi-Fi.",
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                color = if (state.busy == null && message?.isError == true) {
                    MaterialTheme.colorScheme.error
                } else {
                    MaterialTheme.colorScheme.onSurfaceVariant
                },
            )
        }
    }

    val button = Modifier.fillMaxWidth().heightIn(min = 52.dp)
    val enabled = state.busy == null
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (state.on) {
            OutlinedButton(onToggle, button, enabled) { Text("Turn Off") }
        } else {
            Button(onToggle, button, enabled) { Text("Connect") }
        }
        OutlinedButton(onScan, button, enabled) { Text("Scan Code in VS Code") }
        Text(
            "Scan only if your computer doesn't connect by itself.",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@Composable
private fun AutoOff(hours: Int, onAutoOff: (Int) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text("Turn off automatically after", style = MaterialTheme.typography.titleSmall)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            for (option in listOf(1, 4, 8, 0)) {
                FilterChip(
                    selected = hours == option,
                    onClick = { onAutoOff(option) },
                    label = { Text(if (option == 0) "Never" else "$option h") },
                )
            }
        }
    }
}

@Composable
private fun SetUp() {
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(20.dp), Arrangement.spacedBy(6.dp)) {
            Text("Finish setting up in VS Code", style = MaterialTheme.typography.titleLarge)
            Text(
                "This app needs a permission that only your computer can give it. " +
                    "Connect this phone once, then open Flutter Wise, choose Add Device and click Install Helper.",
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}
