package app.braid.mobile.data.reminder

import android.Manifest
import android.app.KeyguardManager
import android.app.Notification
import android.app.PendingIntent
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import app.braid.mobile.R
import app.braid.mobile.ReminderAlertActivity
import app.braid.mobile.domain.reminder.Reminder
import app.braid.mobile.domain.reminder.offsetLabel
import kotlinx.coroutines.delay

private const val SCREEN_WAKE_TAG = "braid:reminder-screen"
private const val SCREEN_WAKE_MILLIS = 10_000L
private const val INTERACTIVE_POLL_MILLIS = 50L
private const val INTERACTIVE_GRACE_MILLIS = 350L
private const val PENDING_FLAGS = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT

internal fun buildReminderNotification(
    context: Context,
    reminder: Reminder,
    fullScreen: Boolean,
    ongoing: Boolean,
    silent: Boolean = false,
): Notification {
    val baseCode = reminder.key.hashCode() * 31
    val open =
        PendingIntent.getActivity(
            context,
            baseCode + 1,
            taskDetailIntent(context, reminder),
            PENDING_FLAGS,
        )
    val builder =
        NotificationCompat
            .Builder(context, REMINDER_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_reminder)
            .setContentTitle(reminder.name)
            .setContentText("Tarefa · ${offsetLabel(reminder.offsetMinutes)}")
            // Alarme, e não lembrete: é a categoria que o Não perturbe deixa passar por padrão.
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setWhen(reminder.triggerAt.toEpochMilli())
            .setOnlyAlertOnce(silent)
            .setSilent(silent)
            .setOngoing(ongoing)
            .setAutoCancel(!ongoing)
            .setContentIntent(open)
            .addAction(0, "Abrir tarefa", open)
    if (ongoing) {
        val dismiss =
            PendingIntent.getService(
                context,
                baseCode + 3,
                ReminderAlertService.dismissIntent(context, reminder.key),
                PENDING_FLAGS,
            )
        builder.addAction(0, "Dispensar", dismiss)
    }
    if (fullScreen) {
        val alert =
            PendingIntent.getActivity(
                context,
                baseCode + 2,
                ReminderAlertActivity.intentFor(context, reminder),
                PENDING_FLAGS,
            )
        builder.setFullScreenIntent(alert, true)
    }
    return builder.build()
}

internal fun postTrayNotification(
    context: Context,
    reminder: Reminder,
    fullScreen: Boolean,
    silent: Boolean = false,
) {
    if (!canPostNotifications(context)) return
    val notification = buildReminderNotification(context, reminder, fullScreen = fullScreen, ongoing = false, silent = silent)
    // A chave é a etiqueta: o mesmo lembrete nunca vira duas notificações.
    try {
        NotificationManagerCompat.from(context).notify(reminder.key, 0, notification)
    } catch (_: SecurityException) {
        // A permissão foi retirada entre a verificação e o envio: sem notificação, sem falha.
    }
}

internal fun canPostNotifications(context: Context): Boolean =
    Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
        ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

internal fun isDeviceInteractive(context: Context): Boolean = context.getSystemService(PowerManager::class.java)?.isInteractive ?: true

internal fun isDeviceLocked(context: Context): Boolean = context.getSystemService(KeyguardManager::class.java)?.isKeyguardLocked ?: false

internal fun openReminderAlertActivity(
    context: Context,
    reminder: Reminder,
) {
    runCatching { context.startActivity(ReminderAlertActivity.intentFor(context, reminder)) }
}

internal fun acquirePartialWakeLock(
    context: Context,
    tag: String,
    timeoutMillis: Long,
): PowerManager.WakeLock? {
    val power = context.getSystemService(PowerManager::class.java) ?: return null
    return runCatching {
        power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, tag).apply {
            setReferenceCounted(false)
            acquire(timeoutMillis)
        }
    }.getOrNull()
}

internal fun releaseWakeLockSafely(wakeLock: PowerManager.WakeLock?) {
    if (wakeLock == null) return
    runCatching {
        if (wakeLock.isHeld) wakeLock.release()
    }
}

/**
 * Acende a tela por conta do app, por alguns segundos: mesmo que nada abra a tela cheia, o lembrete aparece
 * com a tela acesa. Onde o sistema não deixa, a chamada não tem efeito.
 */
internal fun wakeScreen(context: Context) {
    val power = context.getSystemService(PowerManager::class.java) ?: return
    runCatching {
        @Suppress("DEPRECATION")
        power
            .newWakeLock(
                PowerManager.SCREEN_BRIGHT_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP or PowerManager.ON_AFTER_RELEASE,
                SCREEN_WAKE_TAG,
            ).acquire(SCREEN_WAKE_MILLIS)
    }
}

/**
 * Espera a [ReminderAlertActivity] resumir e a tela ficar interativa. Em painéis OLED da Samsung o `onResume` pode
 * rodar poucos milissegundos antes de `PowerManager.isInteractive` virar `true`, então aguardamos uma janela curta.
 */
internal suspend fun awaitAlertVisible(
    context: Context,
    presence: ReminderAlertPresence,
    key: String,
    timeoutMillis: Long,
): Boolean {
    if (!presence.awaitShown(key, timeoutMillis)) return false
    var remaining = INTERACTIVE_GRACE_MILLIS
    while (!isDeviceInteractive(context) && remaining > 0L) {
        delay(INTERACTIVE_POLL_MILLIS)
        remaining -= INTERACTIVE_POLL_MILLIS
    }
    return isDeviceInteractive(context)
}
