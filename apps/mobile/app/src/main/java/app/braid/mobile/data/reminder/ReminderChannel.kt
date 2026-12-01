package app.braid.mobile.data.reminder

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.media.AudioAttributes
import androidx.core.net.toUri
import app.braid.mobile.R

internal const val REMINDER_CHANNEL_ID = "reminders_chime"
private const val LEGACY_CHANNEL_ID = "reminders"

/**
 * O canal leva o som do Braid. O som de um canal não muda depois de criado, então o canal tem id novo e o antigo
 * (`reminders`, com o som padrão do sistema) é apagado. Criar de novo um canal que já existe não mexe nele.
 */
internal fun createReminderChannel(context: Context) {
    val system = context.getSystemService(NotificationManager::class.java)
    system.deleteNotificationChannel(LEGACY_CHANNEL_ID)
    val channel = NotificationChannel(REMINDER_CHANNEL_ID, "Lembretes", NotificationManager.IMPORTANCE_HIGH)
    channel.description = "Avisos antes do horário das suas tarefas."
    channel.setSound(
        "android.resource://${context.packageName}/${R.raw.reminder_chime}".toUri(),
        AudioAttributes
            .Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build(),
    )
    channel.enableVibration(true)
    channel.lockscreenVisibility = Notification.VISIBILITY_PUBLIC
    system.createNotificationChannel(channel)
}
