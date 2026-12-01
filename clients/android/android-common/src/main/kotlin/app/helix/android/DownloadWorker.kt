package app.helix.android

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.pm.ServiceInfo
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.work.*
import app.helix.auth.AuthState
import kotlinx.coroutines.*

/**
 * Carries the download queue on after the viewer leaves the app. The queue itself lives in the encrypted index, so a
 * killed process, a reboot or a lost network just means this runs again and continues where the bytes stopped. The
 * notification says that something is downloading, never what.
 */
class DownloadWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val container = Helix.container
        val manager = container.manager() ?: return Result.success()
        if (manager.state.value !is AuthState.SignedIn) manager.restore()
        if (manager.state.value !is AuthState.SignedIn) return Result.success()
        val hub = container.offline
        return coroutineScope {
            // A foreground start can be refused when Android relaunches us in the background; the transfer still runs.
            runCatching { setForeground(info(null)) }
            val progress = launch { while (isActive) { delay(1_000); hub.refresh(); runCatching { setForeground(info(hub.activePercent())) } } }
            try {
                if (hub.drain()) Result.retry() else Result.success()
            } finally { progress.cancel(); hub.refresh() }
        }
    }

    override suspend fun getForegroundInfo(): ForegroundInfo = info(null)

    private fun info(percent: Int?): ForegroundInfo {
        val nm = applicationContext.getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= 26) nm.createNotificationChannel(NotificationChannel(CHANNEL, "Downloads", NotificationManager.IMPORTANCE_LOW))
        val n = NotificationCompat.Builder(applicationContext, CHANNEL)
            .setSmallIcon(android.R.drawable.stat_sys_download).setContentTitle("Downloading for offline viewing")
            .setContentText(percent?.let { "$it%" } ?: "Preparing").setProgress(100, percent ?: 0, percent == null)
            .setOngoing(true).setOnlyAlertOnce(true).setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .addAction(0, "Cancel for now", WorkManager.getInstance(applicationContext).createCancelPendingIntent(id)).build()
        return if (Build.VERSION.SDK_INT >= 29) ForegroundInfo(NOTIFICATION, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC) else ForegroundInfo(NOTIFICATION, n)
    }

    companion object {
        private const val CHANNEL = "downloads"
        private const val NOTIFICATION = 41
        const val WORK = "helix-downloads"

        /** Run the queue as soon as the viewer's network and charging rules allow. Replaces a run that is waiting to retry. */
        fun schedule(context: Context, wifiOnly: Boolean, chargingOnly: Boolean) {
            val request = OneTimeWorkRequestBuilder<DownloadWorker>()
                .setConstraints(Constraints.Builder().setRequiredNetworkType(if (wifiOnly) NetworkType.UNMETERED else NetworkType.CONNECTED).setRequiresCharging(chargingOnly).build())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, java.util.concurrent.TimeUnit.SECONDS)
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork(WORK, ExistingWorkPolicy.REPLACE, request)
        }
        fun cancel(context: Context) { WorkManager.getInstance(context).cancelUniqueWork(WORK) }
    }
}
