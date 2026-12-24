package com.tropaai.mobile

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import com.tropaai.mobile.work.DeviceSyncWorker
import java.util.concurrent.TimeUnit

class TropaApplication : Application() {
    companion object {
        const val CHANNEL_TASKS = "tropa_tasks"
        const val CHANNEL_ALARMS = "tropa_alarms"
    }

    override fun onCreate() {
        super.onCreate()
        createNotificationChannels()
        scheduleSyncWork()
    }

    private fun createNotificationChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_TASKS, getString(R.string.notif_channel_tasks), NotificationManager.IMPORTANCE_DEFAULT)
            )
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_ALARMS, getString(R.string.notif_channel_alarms), NotificationManager.IMPORTANCE_HIGH)
            )
        }
    }

    private fun scheduleSyncWork() {
        val constraints = Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .build()
        val req = PeriodicWorkRequestBuilder<DeviceSyncWorker>(15, TimeUnit.MINUTES)
            .setConstraints(constraints)
            .build()
        WorkManager.getInstance(this).enqueueUniquePeriodicWork(
            "tropa_device_sync",
            ExistingPeriodicWorkPolicy.KEEP,
            req
        )
    }
}
