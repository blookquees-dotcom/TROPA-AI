package com.tropaai.mobile.work

import android.app.NotificationManager
import android.content.Context
import androidx.core.app.NotificationCompat
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import com.tropaai.mobile.TropaApplication
import com.tropaai.mobile.data.SecureStore
import com.tropaai.mobile.data.TropaApiClient

/**
 * Deferrable background sync respecting Android battery & Doze restrictions.
 * Never promises permanent socket keep-alive when Android suspends the process.
 */
class DeviceSyncWorker(
    appContext: Context,
    params: WorkerParameters,
) : CoroutineWorker(appContext, params) {
    override suspend fun doWork(): Result {
        val store = SecureStore(applicationContext)
        val account = store.accountEmail ?: return Result.success()
        val api = TropaApiClient(store)
        val overview = api.fetchOverview(account).getOrNull() ?: return Result.retry()

        val finished = overview.tasks.firstOrNull { it.status == "completed" || it.status == "failed" }
        if (finished != null) {
            val nm = applicationContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val title = if (finished.status == "completed") "Tarefa concluída no PC" else "Erro de execução no PC"
            val notif = NotificationCompat.Builder(applicationContext, TropaApplication.CHANNEL_TASKS)
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentTitle(title)
                .setContentText(finished.title)
                .setAutoCancel(true)
                .build()
            nm.notify(finished.id.hashCode(), notif)
        }
        return Result.success()
    }
}
