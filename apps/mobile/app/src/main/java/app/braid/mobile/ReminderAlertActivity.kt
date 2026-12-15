package app.braid.mobile

import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.app.NotificationManagerCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import app.braid.mobile.core.designsystem.BraidTheme
import app.braid.mobile.data.reminder.ReminderAlertPresence
import app.braid.mobile.data.reminder.ReminderAlertService
import app.braid.mobile.data.reminder.putReminder
import app.braid.mobile.data.reminder.reminderOrNull
import app.braid.mobile.data.reminder.reminderUri
import app.braid.mobile.data.reminder.taskDetailIntent
import app.braid.mobile.domain.reminder.Reminder
import app.braid.mobile.domain.reminder.isStillRelevant
import app.braid.mobile.domain.settings.ThemeRepository
import app.braid.mobile.domain.settings.isBlack
import app.braid.mobile.domain.settings.isDark
import app.braid.mobile.domain.time.AppClock
import app.braid.mobile.ui.reminders.ReminderAlertScreen
import dagger.hilt.android.AndroidEntryPoint
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import javax.inject.Inject

/** Por quanto tempo a tela fica acesa esperando a pessoa; depois vale o tempo de tela do aparelho. */
private const val KEEP_AWAKE_MILLIS = 120_000L

/**
 * A tela cheia do lembrete: abre pelo sistema ou pelo app (os dois caminhos de `AndroidReminderNotifier`), acende a tela,
 * a mantém acesa por [KEEP_AWAKE_MILLIS] e fica por cima do bloqueio. Se a tela apaga sem resposta, ela continua lá para
 * quem acender o aparelho, até ser dispensada, a tarefa ser aberta ou o lembrete deixar de valer (a tarefa começou ou já
 * passou 1 h).
 */
@AndroidEntryPoint
class ReminderAlertActivity : ComponentActivity() {
    @Inject lateinit var clock: AppClock

    @Inject lateinit var themes: ThemeRepository

    @Inject lateinit var presence: ReminderAlertPresence

    private var reminder by mutableStateOf<Reminder?>(null)

    /** Falso até a tela aparecer pela primeira vez. */
    private var appeared = false

    private var keepAwake: Job? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val first = intent.reminderOrNull()
        if (first == null) {
            finish()
            return
        }
        reminder = first
        // Refeita pelo sistema depois de o processo morrer: a presença nova não viu a entrega, e sem isto uma dispensa
        // posterior não fecharia esta tela. Nunca começa uma entrega: a dispensa entre o pedido de abrir e este ponto vale.
        if (savedInstanceState != null) presence.adoptRestored(first.key)
        showOverLockScreen()
        keepScreenOn()
        // A tarefa virou reservada, feita ou cancelada: o lembrete deixou de valer e a tela se fecha. O estado vem já na
        // assinatura, então uma dispensa que passou entre o pedido de abrir e este ponto também fecha, sem piscar o lembrete.
        if (silenced(first)) {
            finish()
            return
        }
        lifecycleScope.launch {
            presence.silencedTasks.collect { if (reminder?.let(::silenced) == true) finish() }
        }

        // Lida antes do primeiro quadro, como na MainActivity: quem escolheu um tema não vê o do sistema piscar.
        val savedTheme = runBlocking { themes.choice.first() }
        setContent {
            val choice by themes.choice.collectAsStateWithLifecycle(initialValue = savedTheme)
            val dark = choice.isDark(isSystemInDarkTheme())
            DisposableEffect(dark) {
                // A barra de status fica sobre o campo colorido, que é claro no tema escuro e fechado no claro.
                enableEdgeToEdge(
                    statusBarStyle =
                        if (dark) SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT) else SystemBarStyle.dark(Color.TRANSPARENT),
                    navigationBarStyle = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT) { dark },
                )
                onDispose {}
            }
            BraidTheme(darkTheme = dark, black = choice.isBlack()) {
                reminder?.let { shown ->
                    ReminderAlertScreen(
                        reminder = shown,
                        clock = clock,
                        onDismiss = { dismiss(shown) },
                        onOpenTask = { openTask(shown) },
                    )
                }
            }
        }
    }

    /** Outro lembrete venceu com a tela ainda acesa: ela passa a mostrar o mais novo. */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val next = intent.reminderOrNull() ?: return
        // O pedido de um lembrete já dispensado (o sistema e o app pedem a mesma tela) é descartado sem fechar a tela: o
        // lembrete que está nela pode ainda valer. Se é o dele que foi dispensado, a assinatura de `onCreate` a fecha.
        if (silenced(next)) return
        setIntent(intent)
        showOverLockScreen()
        // O sistema e o app podem pedir a mesma tela: o segundo pedido não reinicia a espera.
        if (next.key != reminder?.key) keepScreenOn()
        reminder = next
    }

    /**
     * Quem acende o aparelho horas depois vê o bloqueio de sempre: vale a mesma 1 h do alarme atrasado, ou um lembrete de
     * um dia antes ficaria sobre o bloqueio o dia inteiro.
     */
    override fun onStart() {
        super.onStart()
        if (appeared && reminder?.let { isStillRelevant(it, clock.now()) } == false) finish()
    }

    override fun onResume() {
        super.onResume()
        appeared = true
        reminder?.let { presence.markShown(it.key) }
    }

    /** A pessoa saiu pelo gesto de início: a tela cheia já foi vista, e a notificação continua na gaveta. */
    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        reminder?.let { shown -> ReminderAlertService.detachToTray(this, shown.key) }
        finish()
    }

    private fun silenced(shown: Reminder) = presence.isSilenced(shown.key, shown.taskId)

    private fun keepScreenOn() {
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        keepAwake?.cancel()
        keepAwake =
            lifecycleScope.launch {
                delay(KEEP_AWAKE_MILLIS)
                window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
    }

    /** As três formas de pedir: o manifest, os métodos novos e as marcas antigas da janela, que alguns aparelhos ainda seguem. */
    private fun showOverLockScreen() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        }
        @Suppress("DEPRECATION")
        window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
    }

    private fun dismiss(shown: Reminder) {
        clearNotification(shown)
        ReminderAlertService.stop(this, shown.key)
        finish()
    }

    /** O detalhe da tarefa fica atrás do bloqueio: o sistema pede o desbloqueio e só então o app abre. */
    private fun openTask(shown: Reminder) {
        val keyguard = getSystemService(KeyguardManager::class.java)
        if (keyguard == null || !keyguard.isKeyguardLocked) {
            openTaskNow(shown)
            return
        }
        keyguard.requestDismissKeyguard(
            this,
            object : KeyguardManager.KeyguardDismissCallback() {
                override fun onDismissSucceeded() = openTaskNow(shown)
            },
        )
    }

    private fun openTaskNow(shown: Reminder) {
        clearNotification(shown)
        ReminderAlertService.stop(this, shown.key)
        startActivity(taskDetailIntent(this, shown))
        finish()
    }

    /** A mesma etiqueta e o mesmo id com que `AndroidReminderNotifier` a publicou. */
    private fun clearNotification(shown: Reminder) = NotificationManagerCompat.from(this).cancel(shown.key, 0)

    companion object {
        /** O intent da tela cheia de [reminder]; o lembrete inteiro viaja nele, porque ela abre sem rede e sem o app. */
        fun intentFor(
            context: Context,
            reminder: Reminder,
        ): Intent =
            Intent(context, ReminderAlertActivity::class.java)
                .setData(reminderUri(reminder.key))
                .putReminder(reminder)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_USER_ACTION)
    }
}
