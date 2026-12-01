package app.braid.mobile.data.reminder

import android.Manifest
import android.app.KeyguardManager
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
import app.braid.mobile.domain.reminder.ReminderDelivery
import app.braid.mobile.domain.reminder.ReminderDeliveryStore
import app.braid.mobile.domain.reminder.ReminderNotifier
import app.braid.mobile.domain.reminder.offsetLabel
import app.braid.mobile.domain.time.AppClock
import dagger.hilt.android.qualifiers.ApplicationContext
import javax.inject.Inject
import javax.inject.Singleton

private const val WAKE_TAG = "braid:reminder"
private const val WAKE_MILLIS = 10_000L

/** Quanto o app espera a tela cheia aparecer antes de tentar de outro jeito. */
private const val OPEN_WAIT_MILLIS = 2_000L

/**
 * A notificação de um lembrete: título é o nome da tarefa, texto "Tarefa · 30 minutos antes", como no web; tocar abre
 * o detalhe da tarefa. Ela toca o som do Braid e sempre vem com a tela cheia ([ReminderAlertActivity]).
 *
 * Há dois caminhos até a tela cheia. O do sistema é o `fullScreenIntent`, que só vale com o aparelho apagado ou
 * bloqueado. O do app é abrir por conta própria, que o Android só deixa a quem está à vista, pode aparecer sobre outros
 * apps ou é o assistente do aparelho; barrado, o pedido não falha, só não abre nada. Por isso os dois vão sempre e o app
 * confere se a tela apareceu ([ReminderAlertPresence]) em vez de supor.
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
            val delivery = ReminderDelivery(reminder.name, reminder.triggerAt, arrivedAt = clock.now(), opened = false)
            deliveries.write(delivery)
            createReminderChannel(context)
            if (present(reminder)) deliveries.write(delivery.copy(opened = true))
        }

        private suspend fun present(reminder: Reminder): Boolean {
            if (isInteractive() && !isLocked()) {
                // Em uso: com a tela cheia aberta a notificação só fica na gaveta, sem outro aviso por cima dela.
                openAlert(reminder)
                val opened = awaitAlert(reminder)
                post(reminder, fullScreen = !opened)
                return opened
            }
            // Apagado ou bloqueado: a notificação vai antes de qualquer outra coisa que acenda a tela. Com ela já acesa e
            // sem bloqueio (tela de bloqueio desligada, ou apagada há poucos segundos), o sistema conclui que o aparelho
            // está em uso e troca a tela cheia por um aviso no topo.
            post(reminder, fullScreen = true)
            openAlert(reminder)
            if (awaitAlert(reminder)) return true
            if (!isInteractive()) wakeScreen()
            openAlert(reminder)
            return awaitAlert(reminder)
        }

        private suspend fun awaitAlert(reminder: Reminder): Boolean = presence.awaitShown(reminder.key, OPEN_WAIT_MILLIS) && isInteractive()

        private fun openAlert(reminder: Reminder) {
            runCatching { context.startActivity(ReminderAlertActivity.intentFor(context, reminder)) }
        }

        private fun post(
            reminder: Reminder,
            fullScreen: Boolean,
        ) {
            if (!canPost()) return
            val open =
                PendingIntent.getActivity(
                    context,
                    reminder.key.hashCode(),
                    taskDetailIntent(context, reminder),
                    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
                )
            val builder =
                NotificationCompat
                    .Builder(context, REMINDER_CHANNEL_ID)
                    .setSmallIcon(R.drawable.ic_stat_reminder)
                    .setContentTitle(reminder.name)
                    .setContentText("Tarefa · ${offsetLabel(reminder.offsetMinutes)}")
                    // Alarme, e não lembrete: é a categoria que o Não perturbe deixa passar por padrão. O som continua o da
                    // notificação, então o modo silencioso segue valendo.
                    .setCategory(NotificationCompat.CATEGORY_ALARM)
                    .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                    .setWhen(reminder.triggerAt.toEpochMilli())
                    .setAutoCancel(true)
                    .setContentIntent(open)
            if (fullScreen) {
                val alert =
                    PendingIntent.getActivity(
                        context,
                        reminder.key.hashCode(),
                        ReminderAlertActivity.intentFor(context, reminder),
                        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
                    )
                builder.setFullScreenIntent(alert, true)
            }
            // A chave é a etiqueta: o mesmo lembrete nunca vira duas notificações.
            try {
                NotificationManagerCompat.from(context).notify(reminder.key, 0, builder.build())
            } catch (_: SecurityException) {
                // A permissão foi retirada entre a verificação e o envio: sem notificação, sem falha.
            }
        }

        private fun isInteractive(): Boolean = context.getSystemService(PowerManager::class.java)?.isInteractive ?: true

        private fun isLocked(): Boolean = context.getSystemService(KeyguardManager::class.java)?.isKeyguardLocked ?: false

        /**
         * Acende a tela por conta do app, por alguns segundos: mesmo que nada abra a tela cheia, o lembrete aparece
         * com a tela acesa. Onde o sistema não deixa, a chamada não tem efeito.
         */
        private fun wakeScreen() {
            val power = context.getSystemService(PowerManager::class.java) ?: return
            runCatching {
                @Suppress("DEPRECATION")
                power
                    .newWakeLock(PowerManager.SCREEN_BRIGHT_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP, WAKE_TAG)
                    .acquire(WAKE_MILLIS)
            }
        }

        private fun canPost(): Boolean =
            Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
                ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
    }
