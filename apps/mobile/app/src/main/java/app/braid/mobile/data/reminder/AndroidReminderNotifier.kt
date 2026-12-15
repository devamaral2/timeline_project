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
            // A entrega começa antes de tudo: uma dispensa que chegar depois dela a cala, uma que veio antes não.
            presence.beginDelivery(reminder.key)
            val started =
                runCatching {
                    ContextCompat.startForegroundService(context, ReminderAlertService.alertIntent(context, reminder))
                }.isSuccess
            if (!started) {
                presentDirectly(reminder)
            }
        }

        override suspend fun dismissTasks(taskIds: Set<String>) {
            // Primeiro a dispensa fica registrada: quem ainda espera (o caminho direto, a tela cheia por abrir) a vê e desiste.
            presence.silence(taskIds)
            // A notificação de um lembrete leva a chave `<id da tarefa>:<âncora>:<deslocamento>` como etiqueta.
            val manager = NotificationManagerCompat.from(context)
            val tags =
                runCatching { manager.activeNotifications }
                    .getOrDefault(emptyList())
                    .mapNotNull { it.tag }
                    .filter { tag -> taskIds.any { tag.startsWith("$it:") } }
            for (tag in tags) manager.cancel(tag, 0)
            ReminderAlertService.stopTasks(context, taskIds)
        }

        private suspend fun presentDirectly(reminder: Reminder) {
            val wakeLock = acquirePartialWakeLock(context, DIRECT_WAKE_TAG, DIRECT_WAKE_MILLIS)
            try {
                val delivery = ReminderDelivery(reminder.name, reminder.triggerAt, arrivedAt = clock.now(), opened = false)
                recordDelivery(delivery)
                if (isDismissed(reminder)) return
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

        /** A tarefa do lembrete foi dispensada enquanto a entrega direta esperava: nada mais é publicado nem aberto por ela. */
        private fun isDismissed(reminder: Reminder) = presence.isSilenced(reminder.key, reminder.taskId)

        /** Publica a notificação da gaveta, a menos que a dispensa tenha chegado antes ou durante a publicação. */
        private fun postUnlessDismissed(
            reminder: Reminder,
            fullScreen: Boolean,
        ) {
            if (isDismissed(reminder)) return
            postTrayNotification(context, reminder, fullScreen = fullScreen)
            // A dispensa cancela o que está publicado: se ela passou entre a checagem e a publicação, desfaz a que sobrou.
            if (isDismissed(reminder)) NotificationManagerCompat.from(context).cancel(reminder.key, 0)
        }

        private fun openUnlessDismissed(reminder: Reminder): Boolean {
            if (isDismissed(reminder)) return false
            openReminderAlertActivity(context, reminder)
            return true
        }

        private suspend fun present(reminder: Reminder): Boolean {
            if (isDeviceInteractive(context) && !isDeviceLocked(context)) {
                // Em uso: com a tela cheia aberta a notificação só fica na gaveta, sem outro aviso por cima dela.
                if (!openUnlessDismissed(reminder)) return false
                val opened = awaitAlertVisible(context, presence, reminder.key, DIRECT_FALLBACK_WAIT_MILLIS)
                postUnlessDismissed(reminder, fullScreen = !opened)
                return opened
            }
            // Apagado ou bloqueado: a notificação com `fullScreenIntent` vai primeiro para o sistema decidir sem corrida.
            postUnlessDismissed(reminder, fullScreen = true)
            if (awaitAlertVisible(context, presence, reminder.key, DIRECT_FULL_SCREEN_WAIT_MILLIS)) return true
            // Cada espera é uma chance de a dispensa chegar: depois dela, nem acende a tela nem abre a Activity.
            if (isDismissed(reminder)) return false
            if (!isDeviceInteractive(context)) wakeScreen(context)
            if (!openUnlessDismissed(reminder)) return false
            return awaitAlertVisible(context, presence, reminder.key, DIRECT_FALLBACK_WAIT_MILLIS)
        }
    }
