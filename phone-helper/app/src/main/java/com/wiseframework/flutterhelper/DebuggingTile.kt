package com.wiseframework.flutterhelper

import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/** The Quick Settings tile: one tap on, one tap off. */
class DebuggingTile : TileService() {
    private val debugging by lazy { WirelessDebugging(this) }
    private var updates: Job? = null

    override fun onStartListening() {
        updates = CoroutineScope(Dispatchers.Main).launch {
            debugging.observe().collect(::show)
        }
    }

    override fun onStopListening() {
        updates?.cancel()
    }

    override fun onClick() {
        when {
            !debugging.isAllowed || !debugging.hasWifi -> openApp()
            debugging.isOn -> debugging.turnOff()
            // Nobody should be able to open the phone to debugging while it's locked.
            isLocked -> unlockAndRun { debugging.requestOn() }
            else -> debugging.requestOn()
        }
    }

    private fun show(on: Boolean) {
        qsTile?.apply {
            state = if (on) Tile.STATE_ACTIVE else Tile.STATE_INACTIVE
            subtitle = if (on) "Debugging on" else "Debugging off"
            updateTile()
        }
    }

    private fun openApp() {
        val intent = Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startActivityAndCollapse(
                PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_IMMUTABLE),
            )
        } else {
            @Suppress("DEPRECATION", "StartActivityAndCollapseDeprecated")
            startActivityAndCollapse(intent)
        }
    }
}
