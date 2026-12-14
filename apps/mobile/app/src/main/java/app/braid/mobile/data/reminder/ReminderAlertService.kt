package app.braid.mobile.data.reminder

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import app.braid.mobile.R
import app.braid.mobile.domain.reminder.Reminder
import app.braid.mobile.domain.reminder.ReminderDelivery
import app.braid.mobile.domain.reminder.ReminderDeliveryStore
import app.braid.mobile.domain.time.AppClock
import dagger.hilt.android.AndroidEntryPoint
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.IOException
import javax.inject.Inject

private const val ALERT_NOTIFICATION_ID = 42_001
private const val SERVICE_WAKE_TAG = "braid:reminder-alert-service"
private const val SERVICE_TIMEOUT_MILLIS = 120_000L
private const val TRAY_ONLY_HOLD_MILLIS = 10_000L
private const val UNLOCKED_OPEN_WAIT_MILLIS = 2_000L
private const val FULL_SCREEN_PRIORITY_WAIT_MILLIS = 1_200L
private const val FALLBACK_OPEN_WAIT_MILLIS = 2_000L

/**
 * Serviço em primeiro plano (`systemExempted`) que segura a CPU acesa, publica a notificação de alarme com
 * `fullScreenIntent` de forma síncrona em `onStartCommand` e acompanha a abertura da tela cheia sem competir com o
 * sistema quando o aparelho está apagado ou bloqueado.
 */
@AndroidEntryPoint
class ReminderAlertService : Service() {
    @Inject lateinit var presence: ReminderAlertPresence

    @Inject lateinit var deliveries: ReminderDeliveryStore

    @Inject lateinit var clock: AppClock

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private var nextAlertToken = 0L
    private var currentToken = 0L
    private var currentKey: String? = null
    private var currentReminder: Reminder? = null
    private var activeJob: Job? = null
    private var wakeLock: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(
        intent: Intent?,
        flags: Int,
        startId: Int,
    ): Int {
        if (intent?.action == ACTION_DISMISS) {
            val key = intent.getStringExtra(EXTRA_DISMISS_KEY)
            if (key != null) NotificationManagerCompat.from(this).cancel(key, 0)
            if (key == null || key == currentKey) {
                stopServiceNow()
            }
            return START_NOT_STICKY
        }
        if (intent?.action == ACTION_DISMISS_TASKS) {
            // A tarefa do lembrete que toca virou reservada, feita ou cancelada: o alarme em primeiro plano se cala.
            val taskIds = intent.getStringArrayListExtra(EXTRA_DISMISS_TASK_IDS).orEmpty().toSet()
            if (currentReminder?.taskId in taskIds) stopServiceNow()
            return START_NOT_STICKY
        }
        if (intent?.action == ACTION_DETACH) {
            val key = intent.getStringExtra(EXTRA_DISMISS_KEY)
            if (key != null && key == currentKey) {
                currentReminder?.let { postTrayNotification(this, it, fullScreen = false, silent = true) }
                stopServiceNow()
            } else if (currentKey == null) {
                stopSelf()
            }
            return START_NOT_STICKY
        }

        createReminderChannel(this)
        val reminder = intent?.reminderOrNull()
        if (reminder == null) {
            // Sempre chama startForeground antes de encerrar se o serviço foi iniciado com startForegroundService.
            val placeholder =
                NotificationCompat
                    .Builder(this, REMINDER_CHANNEL_ID)
                    .setSmallIcon(R.drawable.ic_stat_reminder)
                    .setContentTitle("Lembrete")
                    .setCategory(NotificationCompat.CATEGORY_ALARM)
                    .build()
            startForegroundCompat(placeholder)
            stopServiceNow()
            return START_NOT_STICKY
        }

        val previous = currentReminder
        if (previous != null && previous.key != reminder.key) {
            postTrayNotification(this, previous, fullScreen = false, silent = true)
        }

        val token = ++nextAlertToken
        currentToken = token
        currentReminder = reminder
        currentKey = reminder.key

        val notification = buildReminderNotification(this, reminder, fullScreen = true, ongoing = true)
        startForegroundCompat(notification)

        releaseWakeLockSafely(wakeLock)
        wakeLock = acquirePartialWakeLock(this, SERVICE_WAKE_TAG, SERVICE_TIMEOUT_MILLIS)

        activeJob?.cancel()
        activeJob =
            serviceScope.launch {
                val delivery = ReminderDelivery(reminder.name, reminder.triggerAt, arrivedAt = clock.now(), opened = false)
                recordDelivery(delivery)

                val opened = present(reminder)
                if (opened) recordDelivery(delivery.copy(opened = true))

                delay(if (opened) SERVICE_TIMEOUT_MILLIS else TRAY_ONLY_HOLD_MILLIS)
                withContext(Dispatchers.Main) {
                    if (currentToken == token) {
                        // Passado o tempo sem resposta (ou se só o aviso comum pôde aparecer), solta o serviço e deixa na gaveta.
                        postTrayNotification(this@ReminderAlertService, reminder, fullScreen = false, silent = true)
                        stopServiceNow()
                    }
                }
            }

        return START_NOT_STICKY
    }

    private suspend fun present(reminder: Reminder): Boolean {
        if (isDeviceInteractive(this) && !isDeviceLocked(this)) {
            openReminderAlertActivity(this, reminder)
            return awaitAlertVisible(this, presence, reminder.key, UNLOCKED_OPEN_WAIT_MILLIS)
        }
        // Com a tela apagada ou bloqueada, `startForeground` acabou de entregar o `fullScreenIntent` ao sistema.
        // Damos prioridade limpa ao sistema antes de tentar acender a tela e abrir a Activity por conta própria.
        if (awaitAlertVisible(this, presence, reminder.key, FULL_SCREEN_PRIORITY_WAIT_MILLIS)) {
            return true
        }
        if (!isDeviceInteractive(this)) wakeScreen(this)
        openReminderAlertActivity(this, reminder)
        return awaitAlertVisible(this, presence, reminder.key, FALLBACK_OPEN_WAIT_MILLIS)
    }

    private fun startForegroundCompat(notification: android.app.Notification) {
        val type =
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_SYSTEM_EXEMPTED
            } else {
                0
            }
        ServiceCompat.startForeground(this, ALERT_NOTIFICATION_ID, notification, type)
    }

    private suspend fun recordDelivery(delivery: ReminderDelivery) {
        try {
            deliveries.write(delivery)
        } catch (_: IOException) {
            // Diagnóstico nunca deve derrubar ou impedir a exibição do lembrete.
        }
    }

    private fun stopServiceNow() {
        currentToken = 0L
        activeJob?.cancel()
        activeJob = null
        currentKey = null
        currentReminder = null
        releaseWakeLockSafely(wakeLock)
        wakeLock = null
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        activeJob?.cancel()
        serviceScope.cancel()
        releaseWakeLockSafely(wakeLock)
        wakeLock = null
        super.onDestroy()
    }

    companion object {
        private const val ACTION_ALERT = "app.braid.mobile.reminder.ALERT"
        private const val ACTION_DISMISS = "app.braid.mobile.reminder.DISMISS"
        private const val ACTION_DETACH = "app.braid.mobile.reminder.DETACH"
        private const val ACTION_DISMISS_TASKS = "app.braid.mobile.reminder.DISMISS_TASKS"
        private const val EXTRA_DISMISS_TASK_IDS = "dismissTaskIds"
        private const val EXTRA_DISMISS_KEY = "dismissKey"

        fun alertIntent(
            context: Context,
            reminder: Reminder,
        ): Intent =
            Intent(context, ReminderAlertService::class.java)
                .setAction(ACTION_ALERT)
                .putReminder(reminder)

        fun dismissIntent(
            context: Context,
            key: String,
        ): Intent =
            Intent(context, ReminderAlertService::class.java)
                .setAction(ACTION_DISMISS)
                .putExtra(EXTRA_DISMISS_KEY, key)

        /** Usa `startService` (nunca `startForegroundService`) para nunca causar crash se o serviço não estiver ativo. */
        fun stop(
            context: Context,
            key: String,
        ) {
            runCatching { context.startService(dismissIntent(context, key)) }
        }

        /** Para o alarme em primeiro plano se ele toca o lembrete de uma das [taskIds]; sem serviço ativo não faz nada. */
        fun stopTasks(
            context: Context,
            taskIds: Set<String>,
        ) {
            val intent =
                Intent(context, ReminderAlertService::class.java)
                    .setAction(ACTION_DISMISS_TASKS)
                    .putStringArrayListExtra(EXTRA_DISMISS_TASK_IDS, ArrayList(taskIds))
            runCatching { context.startService(intent) }
        }

        /** Solta o serviço em primeiro plano mantendo uma notificação comum na gaveta. */
        fun detachToTray(
            context: Context,
            key: String,
        ) {
            val intent =
                Intent(context, ReminderAlertService::class.java)
                    .setAction(ACTION_DETACH)
                    .putExtra(EXTRA_DISMISS_KEY, key)
            runCatching { context.startService(intent) }
        }
    }
}
