package com.ivy.wallet

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.ivy.data.sync.AutoEntry
import com.ivy.ui.R as UiR
import java.text.NumberFormat
import java.util.Locale

/**
 * "Entry added" notification for transactions that the email auto-entry feature logged:
 * shows only the amount, title and category. Tapping it opens the app.
 */
class AutoEntryNotifier(private val context: Context) {

    fun show(entries: List<AutoEntry>) {
        val manager = NotificationManagerCompat.from(context)
        if (!manager.areNotificationsEnabled()) return
        ensureChannel()

        val tap = PendingIntent.getActivity(
            context,
            0,
            Intent(context, RootActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val color = ContextCompat.getColor(context, UiR.color.green)

        // At most 5 individual notifications; the rest are summarized so a backlog doesn't flood the shade.
        entries.take(MAX_SINGLE).forEach { e ->
            val income = e.type == "INCOME"
            val text = listOfNotNull(
                (if (income) "+" else "−") + money(e.amount) + (e.currency?.let { " $it" } ?: ""),
                e.title?.takeIf { it.isNotBlank() },
                e.category?.takeIf { it.isNotBlank() },
            ).joinToString(" · ")
            val n = NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(UiR.drawable.ic_notification)
                .setColor(color)
                .setContentTitle(if (income) "Income added" else "Expense added")
                .setContentText(text)
                .setStyle(NotificationCompat.BigTextStyle().bigText(text))
                .setContentIntent(tap)
                .setAutoCancel(true)
                .setGroup(GROUP)
                .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                .build()
            manager.notify(e.id.hashCode(), n)
        }
        if (entries.size > MAX_SINGLE) {
            val more = entries.size - MAX_SINGLE
            val n = NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(UiR.drawable.ic_notification)
                .setColor(color)
                .setContentTitle("$more more entries added")
                .setContentIntent(tap)
                .setAutoCancel(true)
                .setGroup(GROUP)
                .build()
            manager.notify(SUMMARY_ID, n)
        }
    }

    private fun money(v: Double): String =
        NumberFormat.getNumberInstance(Locale.getDefault()).apply {
            minimumFractionDigits = 2
            maximumFractionDigits = 2
        }.format(v)

    private fun ensureChannel() {
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (nm.getNotificationChannel(CHANNEL_ID) == null) {
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_ID, "New entries", NotificationManager.IMPORTANCE_DEFAULT).apply {
                    description = "When an email alert from your bank is logged automatically."
                }
            )
        }
    }

    private companion object {
        const val CHANNEL_ID = "auto_entries"
        const val GROUP = "auto_entries_group"
        const val SUMMARY_ID = 7001
        const val MAX_SINGLE = 5
    }
}
