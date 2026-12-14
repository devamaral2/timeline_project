package app.braid.mobile.data.reminder

import android.content.Context
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import app.braid.mobile.domain.reminder.Reminder
import app.braid.mobile.domain.reminder.ReminderDelivery
import app.braid.mobile.domain.reminder.ReminderDeliveryStore
import app.braid.mobile.domain.reminder.ReminderNotifier
import app.braid.mobile.domain.time.AppClock
import dagger.hilt.android.qualifiers.ApplicationContext
import java.io.IOException
import javax.inject.Inject
import javax.inject.Singleton

private const val DIRECT_WAKE_TAG = "braid:reminder-direct"
private const val DIRECT_WAKE_MILLIS = 10_000L
private const val DIRECT_FULL_SCREEN_WAIT_MILLIS = 1_200L
private const val DIRECT_FALLBACK_WAIT_MILLIS = 2_000L

/**
 * A notificação de um lembrete: inicia o [ReminderAlertService] (`systemExempted`) para garantir execução em primeiro
 * plano, som de alarme e `fullScreenIntent` mesmo com a tela apagada ou no One UI/Samsung. Se o sistema recusar o
 * serviço em primeiro plano (ex.: disparo direto do boot no Android 15+), cai para publicação direta com WakeLock.
 */
@Singleton
class AndroidReminderNotifier
    @Inject
    constructor(
        @ApplicationContext private val context: Context,
        private val presence: ReminderAlertPresence,
        private val deliveries: ReminderDeliveryStore,
        private val clock: AppClock,
    ) : ReminderNotifier {
        override suspend fun show(reminder: Reminder) {
            createReminderChannel(context)
            val started =
                runCatching {
                    ContextCompat.startForegroundService(context, ReminderAlertService.alertIntent(context, reminder))
                }.isSuccess
            if (!started) {
                presentDirectly(reminder)
            }
        }

        override suspend fun dismissTasks(taskIds: Set<String>) {
            // A notificação de um lembrete leva a chave `<id da tarefa>:<âncora>:<deslocamento>` como etiqueta.
            val manager = NotificationManagerCompat.from(context)
            val tags =
                runCatching { manager.activeNotifications }
                    .getOrDefault(emptyList())
                    .mapNotNull { it.tag }
                    .filter { tag -> taskIds.any { tag.startsWith("$it:") } }
            for (tag in tags) manager.cancel(tag, 0)
            ReminderAlertService.stopTasks(context, taskIds)
            presence.silence(taskIds)
        }

        private suspend fun presentDirectly(reminder: Reminder) {
            val wakeLock = acquirePartialWakeLock(context, DIRECT_WAKE_TAG, DIRECT_WAKE_MILLIS)
            try {
                val delivery = ReminderDelivery(reminder.name, reminder.triggerAt, arrivedAt = clock.now(), opened = false)
                recordDelivery(delivery)
                if (present(reminder)) recordDelivery(delivery.copy(opened = true))
            } finally {
                releaseWakeLockSafely(wakeLock)
            }
        }

        private suspend fun recordDelivery(delivery: ReminderDelivery) {
            try {
                deliveries.write(delivery)
            } catch (_: IOException) {
                // Diagnóstico nunca deve impedir o alerta de abrir.
            }
        }

        private suspend fun present(reminder: Reminder): Boolean {
            if (isDeviceInteractive(context) && !isDeviceLocked(context)) {
                // Em uso: com a tela cheia aberta a notificação só fica na gaveta, sem outro aviso por cima dela.
                openReminderAlertActivity(context, reminder)
                val opened = awaitAlertVisible(context, presence, reminder.key, DIRECT_FALLBACK_WAIT_MILLIS)
                postTrayNotification(context, reminder, fullScreen = !opened)
                return opened
            }
            // Apagado ou bloqueado: a notificação com `fullScreenIntent` vai primeiro para o sistema decidir sem corrida.
            postTrayNotification(context, reminder, fullScreen = true)
            if (awaitAlertVisible(context, presence, reminder.key, DIRECT_FULL_SCREEN_WAIT_MILLIS)) return true
            if (!isDeviceInteractive(context)) wakeScreen(context)
            openReminderAlertActivity(context, reminder)
            return awaitAlertVisible(context, presence, reminder.key, DIRECT_FALLBACK_WAIT_MILLIS)
        }
    }
