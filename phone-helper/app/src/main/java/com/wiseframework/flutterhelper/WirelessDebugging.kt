package com.wiseframework.flutterhelper

import android.Manifest
import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.database.ContentObserver
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import androidx.core.content.edit
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull

/** Turns Android's Wireless debugging on and off, and off again after a while. */
class WirelessDebugging(context: Context) {
    private val context = context.applicationContext
    private val resolver = this.context.contentResolver
    private val preferences = this.context.getSharedPreferences("helper", Context.MODE_PRIVATE)

    val isOn: Boolean
        get() = Settings.Global.getInt(resolver, SETTING, 0) == 1

    /** Granted over adb by the extension, and kept until the app is uninstalled. */
    val isAllowed: Boolean
        get() = context.checkSelfPermission(Manifest.permission.WRITE_SECURE_SETTINGS) ==
            PackageManager.PERMISSION_GRANTED

    val hasWifi: Boolean
        get() {
            val manager = context.getSystemService(ConnectivityManager::class.java)
            // A VPN can be the active network, with Wi-Fi underneath it.
            @Suppress("DEPRECATION")
            return manager.allNetworks.any {
                manager.getNetworkCapabilities(it)
                    ?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true
            }
        }

    /** Zero means never. */
    var autoOffHours: Int
        get() = preferences.getInt(AUTO_OFF, 8)
        set(hours) {
            preferences.edit { putInt(AUTO_OFF, hours) }
            if (isOn) scheduleAutoOff()
        }

    /** Emits the state now and on every change, whoever makes it. */
    fun observe(): Flow<Boolean> = callbackFlow {
        val observer = object : ContentObserver(Handler(Looper.getMainLooper())) {
            override fun onChange(selfChange: Boolean) {
                trySend(isOn)
            }
        }
        resolver.registerContentObserver(Settings.Global.getUriFor(SETTING), false, observer)
        trySend(isOn)
        awaitClose { resolver.unregisterContentObserver(observer) }
    }

    /**
     * Asks for it without waiting. On a network it hasn't seen, Android sets the
     * value back to 0 and asks the user, then sets it to 1 if they allow it.
     */
    fun requestOn() {
        Settings.Global.putInt(resolver, SETTING, 1)
        scheduleAutoOff()
    }

    /** Returns false if the user didn't allow it in time. */
    suspend fun turnOn(): Boolean {
        if (!isOn) requestOn()
        return withTimeoutOrNull(PROMPT_TIMEOUT_MS) { observe().first { it } } != null
    }

    fun turnOff() {
        Settings.Global.putInt(resolver, SETTING, 0)
        alarms.cancel(autoOffIntent)
    }

    private val alarms = this.context.getSystemService(AlarmManager::class.java)

    private val autoOffIntent: PendingIntent
        get() = PendingIntent.getBroadcast(
            context,
            0,
            Intent(context, AutoOffReceiver::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )

    private fun scheduleAutoOff() {
        if (autoOffHours == 0) {
            alarms.cancel(autoOffIntent)
            return
        }
        // Inexact, which needs no permission. A few minutes either way is fine.
        alarms.setAndAllowWhileIdle(
            AlarmManager.ELAPSED_REALTIME_WAKEUP,
            SystemClock.elapsedRealtime() + autoOffHours * 3_600_000L,
            autoOffIntent,
        )
    }

    private companion object {
        /** Settings.Global.ADB_WIFI_ENABLED, which isn't in the public SDK. */
        const val SETTING = "adb_wifi_enabled"
        const val AUTO_OFF = "autoOffHours"
        const val PROMPT_TIMEOUT_MS = 60_000L
    }
}

class AutoOffReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val debugging = WirelessDebugging(context)
        if (debugging.isAllowed) debugging.turnOff()
    }
}
