package com.tropaai.mobile.work

import android.app.NotificationManager
import android.content.Context
import androidx.core.app.NotificationCompat
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import com.tropaai.mobile.TropaApplication
import com.tropaai.mobile.data.DeviceTelemetry
import com.tropaai.mobile.data.SecureStore
import com.tropaai.mobile.data.TropaApiClient

/**
 * Deferrable background sync respecting Android battery & Doze restrictions.
 * Publishes real telemetry and responds to explicit location requests ONLY when authorized.
 */
class DeviceSyncWorker(
    appContext: Context,
    params: WorkerParameters,
) : CoroutineWorker(appContext, params) {
    override suspend fun doWork(): Result {
        val store = SecureStore(applicationContext)
        val account = store.accountId ?: store.accountEmail ?: return Result.success()
        val api = TropaApiClient(store)

        if (!store.deviceId.isNullOrBlank()) {
            val snapshot = DeviceTelemetry.readSnapshot(applicationContext)
            val locationRequestedAt = api.sendHeartbeat(snapshot).getOrNull()
            if (locationRequestedAt != null && store.locationSharingEnabled) {
                val fix = DeviceTelemetry.readBestLastKnownLocation(applicationContext)
                if (fix != null) {
                    api.sendLocationFix(fix)
                }
            }
        }

        val overview = api.fetchOverview(account).getOrNull() ?: return Result.retry()

        val finished = overview.tasks.firstOrNull {
            it.status == "completed" || it.status == "failed" || it.status == "awaiting_confirmation"
        }
        if (finished != null) {
            val nm = applicationContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val title = when (finished.status) {
                "completed" -> "Resposta do TROPA AI no PC"
                "awaiting_confirmation" -> "Confirmação necessária no PC"
                else -> "Erro ao executar no PC"
            }
            val notif = NotificationCompat.Builder(applicationContext, TropaApplication.CHANNEL_TASKS)
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentTitle(title)
                .setContentText(finished.replyText ?: finished.errorMessage ?: finished.title)
                .setAutoCancel(true)
                .build()
            nm.notify(finished.id.hashCode(), notif)
        }
        return Result.success()
    }
}
