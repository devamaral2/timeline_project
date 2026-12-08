package app.braid.mobile.data.reminder

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import app.braid.mobile.domain.reminder.ReminderSync
import app.braid.mobile.domain.session.SessionRepository
import dagger.hilt.android.AndroidEntryPoint
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import javax.inject.Inject

/**
 * Pulso paralelo ao WorkManager para reler os lembretes a cada 15 minutos mesmo quando o fabricante (Samsung One UI)
 * adia o JobScheduler em Doze. Usa `setExactAndAllowWhileIdle`, nunca `setAlarmClock`.
 */
@AndroidEntryPoint
class ReminderRefreshReceiver : BroadcastReceiver() {
    @Inject lateinit var sync: ReminderSync

    @Inject lateinit var session: SessionRepository

    override fun onReceive(
        context: Context,
        intent: Intent,
    ) {
        if (intent.action != ACTION_REFRESH) return
        val wakeLock = acquirePartialWakeLock(context, WAKE_TAG, WAKE_MILLIS)
        val pending = goAsync()
        CoroutineScope(SupervisorJob() + Dispatchers.Default).launch {
            try {
                if (session.hasStoredSession()) {
                    WorkManagerBackgroundRefresh.scheduleNextHeartbeat(context, force = true)
                }
                try {
                    withTimeoutOrNull(REFRESH_BUDGET_MS) { sync.refreshWhenSignedIn() }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    // Falha transitória de rede ou armazenamento não derruba o processo; o próximo pulso já está agendado.
                }
            } finally {
                releaseWakeLockSafely(wakeLock)
                pending.finish()
            }
        }
    }

    companion object {
        private const val ACTION_REFRESH = "app.braid.mobile.REMINDER_REFRESH"
        private const val WAKE_TAG = "braid:refresh-receiver"
        private const val WAKE_MILLIS = 25_000L
        private const val REFRESH_BUDGET_MS = 20_000L

        fun intentFor(context: Context): Intent =
            Intent(ACTION_REFRESH)
                .setPackage(context.packageName)
                .setClass(context, ReminderRefreshReceiver::class.java)
    }
}
