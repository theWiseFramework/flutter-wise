package com.wiseframework.flutterhelper

import android.content.Context
import android.net.Uri
import android.os.Build
import android.provider.Settings
import java.io.IOException
import java.net.InetSocketAddress
import java.net.Socket
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject

/**
 * What the code in VS Code holds: where the extension is listening, and a
 * one-time token that proves this phone saw the code.
 */
data class ComputerLink(
    val hosts: List<String>,
    val port: Int,
    val token: String,
    val name: String,
) {
    /**
     * Tells the computer where to connect. It answers once it has tried, with
     * "ok" or the reason it couldn't. Returns that reason, or null.
     */
    suspend fun send(context: Context, service: AdbService): String? = withContext(Dispatchers.IO) {
        val message = JSONObject()
            .put("token", token)
            .put("port", service.port)
            .put("id", service.name)
            .put("name", Settings.Global.getString(context.contentResolver, "device_name") ?: Build.MODEL)

        for (host in hosts) {
            val socket = Socket()
            try {
                socket.connect(InetSocketAddress(host, port), CONNECT_TIMEOUT_MS)
            } catch (_: IOException) {
                // A computer can have several addresses. Only one needs to work.
                socket.close()
                continue
            }
            return@withContext try {
                socket.use {
                    it.soTimeout = ANSWER_TIMEOUT_MS
                    it.getOutputStream().write("$message\n".toByteArray())
                    when (val answer = it.getInputStream().bufferedReader().readLine()) {
                        "ok" -> null
                        null -> "The code is no longer valid. Show a new one in VS Code."
                        else -> answer
                    }
                }
            } catch (_: IOException) {
                "$name stopped answering. Try again."
            }
        }
        "Couldn't reach $name. If the code isn't new, show another one. Otherwise, check that both are on the same Wi-Fi and that its firewall allows VS Code."
    }

    companion object {
        private const val CONNECT_TIMEOUT_MS = 3_000
        private const val ANSWER_TIMEOUT_MS = 60_000

        fun parse(text: String?): ComputerLink? {
            val uri = Uri.parse(text ?: return null)
            if (uri.scheme != "flutterwise" || uri.host != "connect") return null
            return ComputerLink(
                hosts = uri.getQueryParameter("h")?.split(",")?.filter(String::isNotBlank)
                    ?.ifEmpty { null } ?: return null,
                port = uri.getQueryParameter("p")?.toIntOrNull()?.takeIf { it in 1..65535 }
                    ?: return null,
                token = uri.getQueryParameter("t") ?: return null,
                name = uri.getQueryParameter("n")?.take(60) ?: "your computer",
            )
        }
    }
}
