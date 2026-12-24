package com.tropaai.mobile.data

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.BatteryManager
import android.os.Build
import androidx.core.content.ContextCompat

data class PhoneTelemetrySnapshot(
    val deviceName: String,
    val manufacturer: String?,
    val model: String?,
    val osLabel: String,
    val connectionType: String,
    val batteryPct: Int?,
    val isCharging: Boolean?,
)

data class GeoFix(
    val lat: Double,
    val lng: Double,
    val accuracyM: Int?,
)

/**
 * Reads ONLY real Android device telemetry. Never fabricates missing values.
 */
object DeviceTelemetry {
    fun readSnapshot(context: Context): PhoneTelemetrySnapshot {
        val manufacturer = Build.MANUFACTURER?.trim()?.takeIf { it.isNotEmpty() }
            ?.replaceFirstChar { it.uppercase() }
        val model = Build.MODEL?.trim()?.takeIf { it.isNotEmpty() }
        val deviceName = listOfNotNull(manufacturer, model)
            .distinct()
            .joinToString(" ")
            .ifBlank { "Celular Android" }
        val osLabel = "Android ${Build.VERSION.RELEASE ?: ""}".trim()

        val connectionType = readConnectionType(context)
        val (batteryPct, isCharging) = readBatteryInfo(context)

        return PhoneTelemetrySnapshot(
            deviceName = deviceName,
            manufacturer = manufacturer,
            model = model,
            osLabel = osLabel,
            connectionType = connectionType,
            batteryPct = batteryPct,
            isCharging = isCharging,
        )
    }

    private fun readConnectionType(context: Context): String {
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
            ?: return "Desconhecida"
        val network = cm.activeNetwork ?: return "Sem conexão"
        val caps = cm.getNetworkCapabilities(network) ?: return "Sem conexão"
        return when {
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "Wi-Fi"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "Dados móveis"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "Ethernet"
            else -> "Conectado"
        }
    }

    private fun readBatteryInfo(context: Context): Pair<Int?, Boolean?> {
        return runCatching {
            val intent = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
                ?: return@runCatching Pair(null, null)
            val level = intent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
            val scale = intent.getIntExtra(BatteryManager.EXTRA_SCALE, -1)
            val pct = if (level >= 0 && scale > 0) ((level * 100f) / scale).toInt().coerceIn(0, 100) else null
            val status = intent.getIntExtra(BatteryManager.EXTRA_STATUS, -1)
            val charging = if (status == -1) null else (
                status == BatteryManager.BATTERY_STATUS_CHARGING ||
                    status == BatteryManager.BATTERY_STATUS_FULL
                )
            Pair(pct, charging)
        }.getOrDefault(Pair(null, null))
    }

    fun hasLocationPermission(context: Context): Boolean {
        val fine = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val coarse = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        return fine || coarse
    }

    @SuppressLint("MissingPermission")
    fun readBestLastKnownLocation(context: Context): GeoFix? {
        if (!hasLocationPermission(context)) return null
        val lm = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return null
        val providers = listOf(
            LocationManager.GPS_PROVIDER,
            LocationManager.NETWORK_PROVIDER,
            LocationManager.PASSIVE_PROVIDER,
        )
        var best: Location? = null
        for (provider in providers) {
            val loc = runCatching { lm.getLastKnownLocation(provider) }.getOrNull() ?: continue
            if (best == null || loc.time > best.time) {
                best = loc
            }
        }
        val fix = best ?: return null
        return GeoFix(
            lat = fix.latitude,
            lng = fix.longitude,
            accuracyM = if (fix.hasAccuracy()) fix.accuracy.toInt() else null,
        )
    }
}
