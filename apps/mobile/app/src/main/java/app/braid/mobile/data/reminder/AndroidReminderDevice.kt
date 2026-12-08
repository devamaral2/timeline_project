package app.braid.mobile.data.reminder

import android.annotation.SuppressLint
import android.app.ActivityManager
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationManager
import android.app.role.RoleManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.core.net.toUri
import app.braid.mobile.domain.reminder.ReminderDevice
import app.braid.mobile.domain.reminder.ReminderDeviceState
import app.braid.mobile.domain.reminder.ReminderGate
import dagger.hilt.android.qualifiers.ApplicationContext
import javax.inject.Inject
import javax.inject.Singleton

/** Os ajustes de verdade, perguntados ao sistema a cada leitura: o usuário os muda fora do app. */
@Singleton
class AndroidReminderDevice
    @Inject
    constructor(
        @ApplicationContext private val context: Context,
    ) : ReminderDevice {
        override fun state(): ReminderDeviceState {
            val notifications = context.getSystemService(NotificationManager::class.java)
            return ReminderDeviceState(
                notificationsEnabled = notifications.areNotificationsEnabled(),
                channelAlerts = notifications.channelAlerts(),
                fullScreenAllowed =
                    Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE || notifications.canUseFullScreenIntent(),
                overlayAllowed = Settings.canDrawOverlays(context) || isAssistant(),
                batteryUnrestricted = batteryUnrestricted(),
                exactAlarmsAllowed =
                    Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
                        context.getSystemService(AlarmManager::class.java).canScheduleExactAlarms(),
                silencesAlarms = notifications.silencesAlarms(),
            )
        }

        override fun openSettings(gate: ReminderGate) {
            val packageUri = "package:${context.packageName}".toUri()
            val details = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, packageUri)
            val wanted =
                when (gate) {
                    ReminderGate.Notifications -> notificationSettings()
                    ReminderGate.Channel -> {
                        // A tela da categoria só abre para uma que já existe.
                        createReminderChannel(context)
                        Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                            .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                            .putExtra(Settings.EXTRA_CHANNEL_ID, REMINDER_CHANNEL_ID)
                    }
                    ReminderGate.FullScreen ->
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                            Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, packageUri)
                        } else {
                            notificationSettings()
                        }
                    ReminderGate.Overlay -> Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, packageUri)
                    // Já isento, o que resta é o uso em segundo plano restrito, que fica nos dados do app.
                    ReminderGate.Battery -> if (batteryExempt()) details else batteryRequest(packageUri)
                    ReminderGate.ExactAlarm ->
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                            Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, packageUri)
                        } else {
                            details
                        }
                    ReminderGate.DoNotDisturb -> Intent(Settings.ACTION_ZEN_MODE_PRIORITY_SETTINGS)
                }
            // Aparelho sem essa tela: os dados do app têm quase todos os ajustes.
            for (intent in listOf(wanted, details)) {
                if (runCatching { context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }.isSuccess) return
            }
        }

        private fun notificationSettings() =
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)

        /** O mesmo pedido da faixa `BatteryPrompt`, com o mesmo motivo: o lembrete na hora é a função do app. */
        @SuppressLint("BatteryLife")
        private fun batteryRequest(packageUri: Uri) = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, packageUri)

        private fun isAssistant(): Boolean =
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q &&
                context.getSystemService(RoleManager::class.java)?.isRoleHeld(RoleManager.ROLE_ASSISTANT) == true

        private fun batteryExempt(): Boolean =
            context.getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(context.packageName)

        private fun batteryUnrestricted(): Boolean {
            val restricted =
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.P &&
                    context.getSystemService(ActivityManager::class.java).isBackgroundRestricted
            return batteryExempt() && !restricted
        }
    }

/** O canal ainda não criado vai nascer alertando. */
private fun NotificationManager.channelAlerts(): Boolean {
    val channel = getNotificationChannel(REMINDER_CHANNEL_ID) ?: return true
    return channel.importance >= NotificationManager.IMPORTANCE_HIGH && channel.lockscreenVisibility != Notification.VISIBILITY_SECRET
}

/** O silêncio total cala tudo; o "só prioridade" e o "só alarmes" só calam alarmes quando o usuário os tirou da lista. */
private fun NotificationManager.silencesAlarms(): Boolean =
    when (currentInterruptionFilter) {
        NotificationManager.INTERRUPTION_FILTER_NONE -> true
        NotificationManager.INTERRUPTION_FILTER_PRIORITY ->
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.R &&
                consolidatedNotificationPolicy.priorityCategories and NotificationManager.Policy.PRIORITY_CATEGORY_ALARMS == 0
        else -> false
    }
