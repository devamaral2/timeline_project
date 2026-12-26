package app.braid.mobile

import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import app.braid.mobile.core.designsystem.BraidTheme
import app.braid.mobile.core.designsystem.LocalProjectMarks
import app.braid.mobile.core.designsystem.ProjectMarkSource
import app.braid.mobile.domain.project.ProjectMarkCatalogRepository
import app.braid.mobile.domain.reminder.ReminderSync
import app.braid.mobile.domain.session.SessionRepository
import app.braid.mobile.domain.session.SessionState
import app.braid.mobile.domain.settings.ThemeRepository
import app.braid.mobile.domain.settings.isBlack
import app.braid.mobile.domain.settings.isDark
import app.braid.mobile.domain.task.TaskChanges
import app.braid.mobile.ui.navigation.AppNavHost
import app.braid.mobile.ui.navigation.launchRequest
import dagger.hilt.android.AndroidEntryPoint
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import javax.inject.Inject

@AndroidEntryPoint
class MainActivity : ComponentActivity() {
    @Inject lateinit var projectMarks: ProjectMarkCatalogRepository

    @Inject lateinit var reminders: ReminderSync

    @Inject lateinit var session: SessionRepository

    @Inject lateinit var taskChanges: TaskChanges

    @Inject lateinit var themes: ThemeRepository

    /** A tarefa que a notificação tocada quer abrir, até a navegação consumi-la. */
    private var requestedTask by mutableStateOf<String?>(null)

    /** A execução cujo pedido de aprovação o assistente quer mostrar, até a navegação abri-la. */
    private var requestedRun by mutableStateOf<String?>(null)

    /** Verdadeiro até a navegação abrir o chat que o assistente pediu. */
    private var requestedChat by mutableStateOf(false)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val request =
            launchRequest(
                recreated = savedInstanceState != null,
                intentTask = intent.requestedTaskId(),
                pendingTask = savedInstanceState?.getString(PENDING_TASK),
                intentChat = intent.wantsChat(),
                intentRun = intent.requestedRunId(),
                pendingRun = savedInstanceState?.getString(PENDING_RUN),
            )
        requestedTask = request.task
        requestedRun = request.run
        requestedChat = request.chat
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT),
        )
        // Com o app aberto a fonte dos lembretes é relida ao abrir, a cada 5 min e a cada mudança de tarefa.
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) { reminders.keepFreshWhileSignedIn(session.state, taskChanges.signals) }
        }
        // A cada vez que o app vem à frente com a sessão aberta, o catálogo da marca é revalidado.
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                session.state
                    .map { it is SessionState.SignedIn }
                    .distinctUntilChanged()
                    .collect { signedIn -> if (signedIn) projectMarks.refresh() }
            }
        }
        // Lida antes do primeiro quadro: quem escolheu um tema não vê o do sistema piscar na abertura.
        val savedTheme = runBlocking { themes.choice.first() }
        setContent {
            val choice by themes.choice.collectAsStateWithLifecycle(initialValue = savedTheme)
            // Sem escolha o sistema decide; com ela, vale o interruptor das Configurações.
            val dark = choice.isDark(isSystemInDarkTheme())
            DisposableEffect(dark) {
                // Os ícones das barras do sistema seguem o tema do app, não o do sistema.
                enableEdgeToEdge(
                    statusBarStyle = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT) { dark },
                    navigationBarStyle = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT) { dark },
                )
                onDispose {}
            }
            val catalog by projectMarks.catalog.collectAsStateWithLifecycle()
            val marks =
                remember(catalog) {
                    ProjectMarkSource(catalog) { glyph -> lifecycleScope.launch { projectMarks.lookUp(glyph) } }
                }
            BraidTheme(darkTheme = dark, black = choice.isBlack()) {
                CompositionLocalProvider(LocalProjectMarks provides marks) {
                    AppNavHost(
                        openTaskId = requestedTask,
                        onOpenTaskHandled = { requestedTask = null },
                        openChat = requestedChat,
                        onOpenChatHandled = { requestedChat = false },
                        openRunId = requestedRun,
                        onOpenRunHandled = { requestedRun = null },
                    )
                }
            }
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putString(PENDING_TASK, requestedTask)
        outState.putString(PENDING_RUN, requestedRun)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        intent.requestedTaskId()?.let { requestedTask = it }
        intent.requestedRunId()?.let { requestedRun = it }
        if (intent.wantsChat()) requestedChat = true
    }

    /** O lembrete de ensaio não é de tarefa nenhuma: abre o app e só. */
    private fun Intent.requestedTaskId(): String? = getStringExtra(EXTRA_TASK_ID)?.takeIf { it.isNotBlank() }

    private fun Intent.requestedRunId(): String? = getStringExtra(EXTRA_RUN_ID)?.takeIf { it.isNotBlank() }

    /** O gesto do assistente do sistema, direto (`ASSIST`) ou pela sessão do Braid ([EXTRA_OPEN_CHAT]). */
    private fun Intent.wantsChat(): Boolean = action == Intent.ACTION_ASSIST || getBooleanExtra(EXTRA_OPEN_CHAT, false)

    companion object {
        private const val PENDING_TASK = "pending-task"
        private const val PENDING_RUN = "pending-run"

        /** O extra que a notificação do lembrete leva: o id da tarefa cujo detalhe abrir. */
        const val EXTRA_TASK_ID = "app.braid.mobile.TASK_ID"

        /** O extra que o assistente digital leva: abrir o app já com o chat à vista. */
        const val EXTRA_OPEN_CHAT = "app.braid.mobile.OPEN_CHAT"

        /** O extra que o painel do assistente leva no "Ver o pedido de aprovação": o id da execução que pediu. */
        const val EXTRA_RUN_ID = "app.braid.mobile.RUN_ID"

        fun openChatIntent(context: Context): Intent = Intent(context, MainActivity::class.java).putExtra(EXTRA_OPEN_CHAT, true)

        fun openRunIntent(
            context: Context,
            runId: String,
        ): Intent = Intent(context, MainActivity::class.java).putExtra(EXTRA_RUN_ID, runId)
    }
}
