package com.lewiseman.flutter_wise

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.lifecycleScope
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning
import com.google.mlkit.vision.barcode.common.Barcode
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    private val debugging by lazy { WirelessDebugging(this) }
    private var state by mutableStateOf(HelperState())
    private var connecting: Job? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (savedInstanceState == null) handle(intent)
        lifecycleScope.launch {
            debugging.observe().collect { on ->
                // What was said about the last change no longer applies.
                val message = if (on == state.on) state.message else null
                state = state.copy(on = on, turnsOffAt = debugging.turnsOffAt, message = message)
            }
        }
        setContent {
            HelperScreen(
                state = state,
                onToggle = ::toggle,
                onScan = ::scan,
                onConfirm = { link ->
                    state = state.copy(confirm = null)
                    connect(link)
                },
                onDismiss = { state = state.copy(confirm = null) },
                onAutoOff = { hours ->
                    debugging.autoOffHours = hours
                    state = state.copy(autoOffHours = hours, turnsOffAt = debugging.turnsOffAt)
                },
            )
        }
    }

    override fun onResume() {
        super.onResume()
        state = state.copy(
            allowed = debugging.isAllowed,
            autoOffHours = debugging.autoOffHours,
            turnsOffAt = debugging.turnsOffAt,
        )
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handle(intent)
    }

    private fun handle(intent: Intent) {
        if (intent.action != Intent.ACTION_VIEW) return
        val link = ComputerLink.parse(intent.dataString)
        // Any app or web page can open this link, so the user has to agree.
        state = if (link != null) state.copy(confirm = link) else state.copy(message = NOT_OUR_CODE)
    }

    private fun toggle() {
        if (state.on) {
            debugging.turnOff()
            state = state.copy(message = null)
        } else {
            run("Turning on…") {
                turnOn()
            }
        }
    }

    private fun scan() {
        val options = GmsBarcodeScannerOptions.Builder()
            .setBarcodeFormats(Barcode.FORMAT_QR_CODE)
            .build()
        GmsBarcodeScanning.getClient(this, options).startScan()
            .addOnSuccessListener { code ->
                val link = ComputerLink.parse(code.rawValue)
                if (link != null) connect(link) else state = state.copy(message = NOT_OUR_CODE)
            }
            .addOnFailureListener {
                state = state.copy(
                    message = Message(
                        "The scanner isn't available. Scan the code with your camera app instead.",
                        isError = true,
                    ),
                )
            }
    }

    private fun connect(link: ComputerLink) = run("Connecting to ${link.name}…") {
        turnOn()?.let { return@run it }
        val service = AdbService.find(this)
            ?: return@run Message("Wireless debugging is on, but didn't start properly. Turn it off and on.", true)
        link.send(this, service)?.let { Message(it, true) } ?: Message("Connected to ${link.name}.")
    }

    /** Returns what went wrong, or null. */
    private suspend fun turnOn(): Message? = when {
        !debugging.isAllowed -> Message("Install this app again from VS Code to give it permission.", true)
        !debugging.hasWifi -> Message("Connect this phone to Wi-Fi first.", true)
        !debugging.turnOn() -> Message("Wireless debugging wasn't allowed on this network.", true)
        else -> null
    }

    private fun run(progress: String, action: suspend () -> Message?) {
        if (connecting?.isActive == true) return
        connecting = lifecycleScope.launch {
            state = state.copy(busy = progress, message = null)
            val result = try {
                action()
            } finally {
                state = state.copy(busy = null)
            }
            state = state.copy(message = result)
        }
    }

    private companion object {
        val NOT_OUR_CODE = Message(
            "That isn't a Flutter Wise connect code. To pair a new computer, use Android's own Wireless debugging screen.",
            isError = true,
        )
    }
}
