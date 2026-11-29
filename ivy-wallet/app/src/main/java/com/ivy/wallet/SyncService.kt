package com.ivy.wallet

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.ivy.data.sync.SyncEngine
import com.ivy.ui.R as UiR
import dagger.hilt.android.AndroidEntryPoint
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import timber.log.Timber
import javax.inject.Inject

/**
 * Keeps the live connection to your database open while the app is closed, so a new entry (for example
 * from a bank email) reaches the phone and its notification appears within seconds instead of the
 * next 15-minute check. Shows one quiet, silent notification, which you can hide in the system settings
 * for the "Live sync" channel.
 */
@AndroidEntryPoint
class SyncService : Service() {

    @Inject
    lateinit var engine: SyncEngine

    override fun onBind(intent: Intent?): IBinder? = null

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    override fun onCreate() {
        super.onCreate()
        if (!engine.isSignedIn) {
            stopSelf()
            return
        }
        val type = if (Build.VERSION.SDK_INT >= 34) ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else 0
        ServiceCompat.startForeground(this, NOTIFICATION_ID, buildNotification(false), type)
        // Keep the notification honest: "Live" when connected, "Reconnecting" when not.
        scope.launch {
            engine.status.map { it.connected }.distinctUntilChanged().collect { live ->
                val nm = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
                nm.notify(NOTIFICATION_ID, buildNotification(live))
            }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (engine.isSignedIn) engine.start() else stopSelf()
        return START_STICKY
    }

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }

    /** Swiping the app away must not end live sync: come straight back. */
    override fun onTaskRemoved(rootIntent: Intent?) {
        start(applicationContext)
        super.onTaskRemoved(rootIntent)
    }

    private fun buildNotification(live: Boolean): Notification {
        val nm = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
        nm.deleteNotificationChannel("live_sync") // the old, hidden-by-default channel
        if (nm.getNotificationChannel(CHANNEL_ID) == null) {
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_ID, "Live sync", NotificationManager.IMPORTANCE_LOW).apply {
                    description = "Keeps new entries arriving instantly. Safe to hide."
                    setShowBadge(false)
                }
            )
        }
        val tap = PendingIntent.getActivity(
            this, 0, Intent(this, RootActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(UiR.drawable.ic_notification)
            .setContentTitle(if (live) "Wallet is live" else "Wallet is reconnecting")
            .setContentText(if (live) "New entries arrive instantly" else "Entries will catch up as soon as you're online")
            .setOngoing(true)
            .setSilent(true)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(tap)
            .build()
    }

    companion object {
        private const val CHANNEL_ID = "live_sync_v2"
        private const val NOTIFICATION_ID = 7002

        /** Safe to call anywhere; Android sometimes refuses to start it from the background. */
        fun start(context: Context) {
            try {
                ContextCompat.startForegroundService(context, Intent(context, SyncService::class.java))
            } catch (e: Exception) {
                Timber.w(e, "Could not start the live sync service")
            }
        }
    }
}

/** Starts live sync again after the phone restarts. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_BOOT_COMPLETED || intent.action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            SyncService.start(context)
        }
    }
}
