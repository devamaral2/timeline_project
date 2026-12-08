package app.braid.mobile.data.reminder

import android.app.AlarmManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import app.braid.mobile.domain.reminder.BackgroundRefresh
import app.braid.mobile.domain.reminder.ReminderSync
import app.braid.mobile.domain.session.SessionRepository
import app.braid.mobile.domain.session.SessionState
import dagger.hilt.android.AndroidEntryPoint
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import javax.inject.Inject

/**
 * Reagenda os alarmes quando o celular reinicia (o sistema os apaga), quando o app é atualizado, quando o relógio ou o
 * fuso mudam e quando o usuário concede ou retira a permissão de alarme exato.
 */
@AndroidEntryPoint
class ReminderBootReceiver : BroadcastReceiver() {
    @Inject lateinit var sync: ReminderSync

    @Inject lateinit var session: SessionRepository

    @Inject lateinit var backgroundRefresh: BackgroundRefresh

    override fun onReceive(
        context: Context,
        intent: Intent,
    ) {
        if (intent.action !in HANDLED) return
        val wakeLock = acquirePartialWakeLock(context, WAKE_TAG, WAKE_MILLIS)
        val pending = goAsync()
        CoroutineScope(SupervisorJob() + Dispatchers.Default).launch {
            try {
                // Primeiro o que está guardado (sem rede, e lê a sessão guardada), depois, se der tempo, a releitura da fonte.
                sync.rescheduleFromSaved()
                if (session.hasStoredSession()) backgroundRefresh.start()
                if (session.state.value is SessionState.SignedIn) withTimeoutOrNull(BUDGET_MS) { sync.refresh() }
            } finally {
                releaseWakeLockSafely(wakeLock)
                pending.finish()
            }
        }
    }

    private companion object {
        const val BUDGET_MS = 20_000L
        const val WAKE_TAG = "braid:boot-receiver"
        const val WAKE_MILLIS = 25_000L
        val HANDLED =
            setOf(
                Intent.ACTION_BOOT_COMPLETED,
                Intent.ACTION_MY_PACKAGE_REPLACED,
                AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED,
                Intent.ACTION_TIME_CHANGED,
                Intent.ACTION_TIMEZONE_CHANGED,
                "android.intent.action.QUICKBOOT_POWERON",
                "com.htc.intent.action.QUICKBOOT_POWERON",
            )
    }
}
