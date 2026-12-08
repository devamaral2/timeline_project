package app.braid.mobile.data.reminder

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.SystemClock
import app.braid.mobile.domain.reminder.Reminder
import app.braid.mobile.domain.reminder.ReminderNotifier
import app.braid.mobile.domain.reminder.ReminderSync
import app.braid.mobile.domain.reminder.isTest
import dagger.hilt.android.AndroidEntryPoint
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import javax.inject.Inject

/** O alarme de um lembrete: mostra a notificação (se ainda vale) e, com o app acordado, relê a fonte para agendar os próximos. */
@AndroidEntryPoint
class ReminderAlarmReceiver : BroadcastReceiver() {
    @Inject lateinit var sync: ReminderSync

    @Inject lateinit var notifier: ReminderNotifier

    override fun onReceive(
        context: Context,
        intent: Intent,
    ) {
        val reminder = intent.reminderOrNull() ?: return
        val wakeLock = acquirePartialWakeLock(context, WAKE_TAG, WAKE_MILLIS)
        val deadline = SystemClock.elapsedRealtime() + RECEIVER_BUDGET_MS
        val pending = goAsync()
        CoroutineScope(SupervisorJob() + Dispatchers.Default).launch {
            try {
                if (reminder.isTest) {
                    notifier.show(reminder)
                    return@launch
                }
                sync.fire(reminder)
                // Melhor esforço, só com o que sobrou: passando do tempo do `goAsync` o sistema encerra o processo, e a tela
                // cheia, que vive nele, cai junto. O que não coube espera a próxima releitura.
                withTimeoutOrNull(deadline - SystemClock.elapsedRealtime()) { sync.refresh() }
            } finally {
                releaseWakeLockSafely(wakeLock)
                pending.finish()
            }
        }
    }

    companion object {
        private const val ACTION = "app.braid.mobile.REMINDER"
        private const val RECEIVER_BUDGET_MS = 8_000L
        private const val WAKE_TAG = "braid:alarm-receiver"
        private const val WAKE_MILLIS = 30_000L

        /** Leva o lembrete inteiro: o alarme dispara com o app fechado e sem rede, então o que se mostra viaja no intent. */
        fun intentFor(
            context: Context,
            reminder: Reminder,
        ): Intent = identityIntentFor(context, reminder.key).putReminder(reminder)

        /** O intent que identifica o alarme de [key], sem o conteúdo; basta para cancelá-lo. */
        fun identityIntentFor(
            context: Context,
            key: String,
        ): Intent =
            Intent(ACTION).setPackage(context.packageName).setClass(context, ReminderAlarmReceiver::class.java).withReminderIdentity(key)
    }
}
