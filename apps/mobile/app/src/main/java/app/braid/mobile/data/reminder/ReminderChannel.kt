package app.braid.mobile.data.reminder

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.media.AudioAttributes
import androidx.core.net.toUri
import app.braid.mobile.R

internal const val REMINDER_CHANNEL_ID = "reminders_alarm"
private val LEGACY_CHANNEL_IDS = listOf("reminders", "reminders_chime")

/**
 * O canal leva o som do Braid com uso de alarme (`USAGE_ALARM`) e `setBypassDnd(true)`. Som e atributos de um canal
 * não mudam depois de criados, então os canais antigos são apagados para que instalações existentes recebam o novo.
 * Criar de novo um canal que já existe não mexe nele.
 */
internal fun createReminderChannel(context: Context) {
    val system = context.getSystemService(NotificationManager::class.java)
    for (legacyId in LEGACY_CHANNEL_IDS) {
        system.deleteNotificationChannel(legacyId)
    }
    val channel = NotificationChannel(REMINDER_CHANNEL_ID, "Lembretes", NotificationManager.IMPORTANCE_HIGH)
    channel.description = "Avisos antes do horário das suas tarefas."
    channel.setSound(
        "android.resource://${context.packageName}/${R.raw.reminder_chime}".toUri(),
        AudioAttributes
            .Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build(),
    )
    channel.enableVibration(true)
    channel.vibrationPattern = longArrayOf(0L, 400L, 200L, 400L)
    channel.lockscreenVisibility = Notification.VISIBILITY_PUBLIC
    channel.setBypassDnd(true)
    system.createNotificationChannel(channel)
}
