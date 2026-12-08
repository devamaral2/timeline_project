package app.braid.mobile.data.reminder

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.os.Build
import android.os.SystemClock
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import app.braid.mobile.domain.reminder.BackgroundRefresh
import dagger.hilt.android.qualifiers.ApplicationContext
import java.util.concurrent.TimeUnit
import javax.inject.Inject
import javax.inject.Singleton

/** O intervalo da releitura de fundo: 15 min é o menor que o WorkManager aceita. */
private const val BACKGROUND_REFRESH_MINUTES = 15L
private const val HEARTBEAT_INTERVAL_MILLIS = 15L * 60L * 1_000L
private const val HEARTBEAT_REQUEST_CODE = 42_002
private const val HEARTBEAT_FLAGS = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
private const val HEARTBEAT_PREFS = "braid_reminder_heartbeat"
private const val KEY_NEXT_HEARTBEAT_ELAPSED = "next_heartbeat_elapsed"
private const val LEGACY_KEY_NEXT_HEARTBEAT_AT = "next_heartbeat_at"

private const val WORK_NAME = "reminders_background_refresh"

/**
 * A [BackgroundRefresh] do WorkManager combinada a um pulso no `AlarmManager` (`ELAPSED_REALTIME_WAKEUP` +
 * `setExactAndAllowWhileIdle`) a cada 15 min: o trabalho periódico sobrevive ao reinício, e o pulso acorda a releitura
 * sem depender do relógio de parede mesmo quando a economia de bateria do fabricante (como o One UI da Samsung) segura
 * o WorkManager em Doze.
 */
@Singleton
class WorkManagerBackgroundRefresh
    @Inject
    constructor(
        @ApplicationContext private val context: Context,
    ) : BackgroundRefresh {
        private val manager get() = WorkManager.getInstance(context)

        override fun start() {
            val request =
                PeriodicWorkRequestBuilder<ReminderRefreshWorker>(BACKGROUND_REFRESH_MINUTES, TimeUnit.MINUTES)
                    .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                    .build()
            manager.enqueueUniquePeriodicWork(WORK_NAME, ExistingPeriodicWorkPolicy.KEEP, request)
            scheduleNextHeartbeat(context, force = false)
        }

        override fun stop() {
            manager.cancelUniqueWork(WORK_NAME)
            cancelHeartbeat(context)
        }

        companion object {
            fun scheduleNextHeartbeat(
                context: Context,
                force: Boolean,
            ) {
                val now = SystemClock.elapsedRealtime()
                val prefs = context.getSharedPreferences(HEARTBEAT_PREFS, Context.MODE_PRIVATE)
                if (!force) {
                    val existing =
                        PendingIntent.getBroadcast(
                            context,
                            HEARTBEAT_REQUEST_CODE,
                            ReminderRefreshReceiver.intentFor(context),
                            HEARTBEAT_FLAGS or PendingIntent.FLAG_NO_CREATE,
                        )
                    val scheduledAt = prefs.getLong(KEY_NEXT_HEARTBEAT_ELAPSED, 0L)
                    if (existing != null && scheduledAt > now && scheduledAt <= now + HEARTBEAT_INTERVAL_MILLIS) return
                }
                val operation =
                    PendingIntent.getBroadcast(
                        context,
                        HEARTBEAT_REQUEST_CODE,
                        ReminderRefreshReceiver.intentFor(context),
                        HEARTBEAT_FLAGS,
                    )
                val alarmManager = context.getSystemService(AlarmManager::class.java) ?: return
                val triggerAt = now + HEARTBEAT_INTERVAL_MILLIS
                prefs
                    .edit()
                    .remove(LEGACY_KEY_NEXT_HEARTBEAT_AT)
                    .putLong(KEY_NEXT_HEARTBEAT_ELAPSED, triggerAt)
                    .apply()
                val canExact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarmManager.canScheduleExactAlarms()
                try {
                    if (canExact) {
                        alarmManager.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, operation)
                    } else {
                        alarmManager.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, operation)
                    }
                } catch (_: SecurityException) {
                    alarmManager.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, operation)
                }
            }

            fun cancelHeartbeat(context: Context) {
                context
                    .getSharedPreferences(HEARTBEAT_PREFS, Context.MODE_PRIVATE)
                    .edit()
                    .remove(LEGACY_KEY_NEXT_HEARTBEAT_AT)
                    .remove(KEY_NEXT_HEARTBEAT_ELAPSED)
                    .apply()
                val existing =
                    PendingIntent.getBroadcast(
                        context,
                        HEARTBEAT_REQUEST_CODE,
                        ReminderRefreshReceiver.intentFor(context),
                        HEARTBEAT_FLAGS or PendingIntent.FLAG_NO_CREATE,
                    ) ?: return
                context.getSystemService(AlarmManager::class.java)?.cancel(existing)
                existing.cancel()
            }
        }
    }
