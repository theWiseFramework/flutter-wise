package com.wiseframework.flutterhelper

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import java.io.IOException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import kotlin.coroutines.resume
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/** This phone's own Wireless debugging service: its stable name and current port. */
data class AdbService(val name: String, val port: Int) {
    companion object {
        private const val TYPE = "_adb-tls-connect._tcp"
        private const val TIMEOUT_MS = 15_000L

        /**
         * Android picks a new port each time and gives apps no way to ask for
         * it, but it announces the port on the network, so listen for that.
         */
        suspend fun find(context: Context): AdbService? {
            val manager = context.getSystemService(NsdManager::class.java)
            val found = Channel<NsdServiceInfo>(Channel.UNLIMITED)
            val listener = object : NsdManager.DiscoveryListener {
                override fun onServiceFound(service: NsdServiceInfo) {
                    found.trySend(service)
                }

                override fun onServiceLost(service: NsdServiceInfo) = Unit
                override fun onDiscoveryStarted(type: String) = Unit
                override fun onDiscoveryStopped(type: String) = Unit
                override fun onStartDiscoveryFailed(type: String, error: Int) {
                    found.close()
                }

                override fun onStopDiscoveryFailed(type: String, error: Int) = Unit
            }

            manager.discoverServices(TYPE, NsdManager.PROTOCOL_DNS_SD, listener)
            try {
                return withTimeoutOrNull(TIMEOUT_MS) {
                    // One at a time: older versions of Android reject the rest.
                    for (service in found) {
                        val resolved = manager.resolve(service) ?: continue
                        if (isThisPhone(resolved)) {
                            return@withTimeoutOrNull AdbService(resolved.serviceName, resolved.port)
                        }
                    }
                    null
                }
            } finally {
                runCatching { manager.stopServiceDiscovery(listener) }
            }
        }

        @Suppress("DEPRECATION") // The replacement needs Android 14.
        private suspend fun NsdManager.resolve(service: NsdServiceInfo): NsdServiceInfo? =
            suspendCancellableCoroutine { continuation ->
                resolveService(service, object : NsdManager.ResolveListener {
                    override fun onServiceResolved(info: NsdServiceInfo) {
                        if (continuation.isActive) continuation.resume(info)
                    }

                    override fun onResolveFailed(info: NsdServiceInfo, error: Int) {
                        if (continuation.isActive) continuation.resume(null)
                    }
                })
            }

        /** Other phones can be announcing the same kind of service. */
        @Suppress("DEPRECATION")
        private suspend fun isThisPhone(service: NsdServiceInfo): Boolean =
            withContext(Dispatchers.IO) {
                val address: InetAddress = service.host ?: return@withContext false
                NetworkInterface.getByInetAddress(address) != null && isInUse(service.port)
            }

        /** Rules out an old announcement from before debugging was last turned on. */
        private fun isInUse(port: Int): Boolean = try {
            ServerSocket().use { it.bind(InetSocketAddress(port)) }
            false
        } catch (_: IOException) {
            true
        }
    }
}
