package com.lewiseman.flutter_wise

import android.text.format.DateFormat
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import java.util.Date
import kotlinx.coroutines.delay

data class Message(val text: String, val isError: Boolean = false)

data class HelperState(
    val on: Boolean = false,
    val allowed: Boolean = true,
    val autoOffHours: Int = 8,
    /** Null while it stays on until someone turns it off. */
    val turnsOffAt: Long? = null,
    /** What is happening now, while the buttons are disabled. */
    val busy: String? = null,
    val message: Message? = null,
    /** A computer the user hasn't agreed to connect to yet. */
    val confirm: ComputerLink? = null,
)

@Composable
fun HelperScreen(
    state: HelperState,
    onToggle: () -> Unit,
    onScan: () -> Unit,
    onConfirm: (ComputerLink) -> Unit,
    onDismiss: () -> Unit,
    onAutoOff: (Int) -> Unit,
) = HelperTheme {
    Surface(Modifier.fillMaxSize()) {
        BoxWithConstraints(Modifier.fillMaxSize().safeDrawingPadding(), Alignment.TopCenter) {
            val height = maxHeight
            val actions: @Composable () -> Unit = {
                if (state.allowed) Controls(state, onToggle, onScan, onAutoOff) else SetUp()
            }
            if (maxWidth > maxHeight && maxWidth >= 560.dp) {
                // Side by side, so a phone held sideways doesn't need scrolling.
                Row(
                    Modifier.widthIn(max = 900.dp).fillMaxSize().padding(horizontal = 24.dp),
                    Arrangement.spacedBy(32.dp),
                    Alignment.CenterVertically,
                ) {
                    Page(Modifier.weight(1f), height, Arrangement.Center) {
                        Status(state, (height * 0.5f).coerceIn(120.dp, 220.dp))
                    }
                    Page(Modifier.weight(1f), height, Arrangement.Center) { actions() }
                }
            } else {
                Page(
                    Modifier.widthIn(max = 480.dp).padding(horizontal = 24.dp),
                    height,
                    Arrangement.SpaceBetween,
                ) {
                    Text(
                        "Flutter Wise",
                        Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 24.dp),
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.SemiBold,
                        textAlign = TextAlign.Center,
                    )
                    Status(state, 220.dp)
                    Spacer(Modifier.size(32.dp))
                    actions()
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

/** At least as tall as the screen, and scrolls when the content is taller. */
@Composable
private fun Page(
    modifier: Modifier,
    height: Dp,
    arrangement: Arrangement.Vertical,
    content: @Composable () -> Unit,
) {
    Column(
        modifier
            .verticalScroll(rememberScrollState())
            .heightIn(min = height)
            .padding(vertical = 16.dp),
        arrangement,
        Alignment.CenterHorizontally,
    ) { content() }
}

@Composable
private fun Status(state: HelperState, owlSize: Dp) {
    val now by produceState(System.currentTimeMillis(), state.turnsOffAt) {
        while (true) {
            value = System.currentTimeMillis()
            delay(30_000)
        }
    }
    val turnsOffAt = state.turnsOffAt
    val timeLeft = when {
        turnsOffAt == null || state.autoOffHours == 0 -> 1f
        else -> ((turnsOffAt - now) / (state.autoOffHours * 3_600_000f)).coerceIn(0f, 1f)
    }

    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Owl(state.on, state.busy != null, timeLeft, owlSize)
        Spacer(Modifier.size(24.dp))
        Text(
            when {
                !state.allowed -> "Finish setting up"
                state.on -> "Wireless debugging is on"
                else -> "Wireless debugging is off"
            },
            Modifier.semantics { heading() },
            style = MaterialTheme.typography.headlineSmall,
            fontWeight = FontWeight.SemiBold,
            textAlign = TextAlign.Center,
        )
        Spacer(Modifier.size(8.dp))

        val context = LocalContext.current
        val problem = state.message?.takeIf { it.isError && state.busy == null }
        Text(
            state.busy ?: state.message?.text ?: when {
                !state.allowed -> "This app needs a permission that only your computer can give it."
                !state.on -> "Connect to use this phone with VS Code over Wi-Fi."
                turnsOffAt != null -> {
                    val time = DateFormat.getTimeFormat(context).format(Date(turnsOffAt))
                    "VS Code connects by itself while its Devices view is open. Turns off around $time."
                }
                else -> "VS Code connects by itself while its Devices view is open."
            },
            Modifier.widthIn(max = 340.dp).semantics { liveRegion = LiveRegionMode.Polite },
            color = with(MaterialTheme.colorScheme) { if (problem != null) error else onSurfaceVariant },
            textAlign = TextAlign.Center,
            // So the owl stays in place when the text changes.
            minLines = 3,
        )
    }
}

@Composable
private fun Controls(
    state: HelperState,
    onToggle: () -> Unit,
    onScan: () -> Unit,
    onAutoOff: (Int) -> Unit,
) {
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
        Text(
            "Turn off automatically after",
            Modifier.fillMaxWidth(),
            style = MaterialTheme.typography.labelLarge,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer(Modifier.size(8.dp))
        SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
            AUTO_OFF_HOURS.forEachIndexed { index, hours ->
                SegmentedButton(
                    selected = state.autoOffHours == hours,
                    onClick = { onAutoOff(hours) },
                    shape = SegmentedButtonDefaults.itemShape(index, AUTO_OFF_HOURS.size),
                    icon = {},
                ) {
                    Text(if (hours == 0) "Never" else "$hours h", maxLines = 1)
                }
            }
        }
        Spacer(Modifier.size(24.dp))

        val button = Modifier.fillMaxWidth().heightIn(min = 56.dp)
        val enabled = state.busy == null
        if (state.on) {
            FilledTonalButton(onToggle, button, enabled) { ButtonText("Turn Off") }
        } else {
            Button(onToggle, button, enabled) { ButtonText("Connect") }
        }
        Spacer(Modifier.size(4.dp))
        TextButton(onScan, button, enabled) {
            Icon(painterResource(R.drawable.ic_scan), null, Modifier.size(22.dp))
            Spacer(Modifier.width(10.dp))
            ButtonText("Scan Code in VS Code")
        }
        Text(
            "Only needed if VS Code doesn't connect by itself.",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
        )
    }
}

@Composable
private fun ButtonText(text: String) =
    Text(text, style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)

@Composable
private fun SetUp() {
    Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(16.dp)) {
        SET_UP_STEPS.forEachIndexed { index, step ->
            Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                Text(
                    "${index + 1}",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.primary,
                )
                Text(step, style = MaterialTheme.typography.bodyLarge)
            }
        }
    }
}

/** Zero is never. */
private val AUTO_OFF_HOURS = listOf(1, 4, 8, 0)

private val SET_UP_STEPS = listOf(
    "Connect this phone to your computer with a cable, or pair it over Wi-Fi.",
    "In VS Code, open Flutter Wise and choose Add Device.",
    "Click Install Helper next to this phone, then come back here.",
)
