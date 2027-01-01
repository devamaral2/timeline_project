package app.braid.mobile.ui.navigation

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.Role
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.toRoute
import app.braid.mobile.core.designsystem.Motion
import app.braid.mobile.domain.chat.ChatCommand
import app.braid.mobile.domain.chat.ModelSettingsTarget
import app.braid.mobile.domain.executor.ViewMode
import app.braid.mobile.domain.project.ProjectsTexts
import app.braid.mobile.domain.session.SessionState
import app.braid.mobile.domain.settings.ThemeChoice
import app.braid.mobile.domain.thread.ConversationTarget
import app.braid.mobile.ui.agenda.AgendaScreen
import app.braid.mobile.ui.agentruns.AgentRunPage
import app.braid.mobile.ui.agents.AgentsScreen
import app.braid.mobile.ui.auth.LoginScreen
import app.braid.mobile.ui.chat.ChatCommandHandlers
import app.braid.mobile.ui.chat.ChatEntityLinks
import app.braid.mobile.ui.chat.ChatOverlay
import app.braid.mobile.ui.chat.ChatViewModel
import app.braid.mobile.ui.chat.FlightKind
import app.braid.mobile.ui.chat.HermesFlight
import app.braid.mobile.ui.chat.HermesFlyer
import app.braid.mobile.ui.chat.LocalEntitiesChanged
import app.braid.mobile.ui.chat.LocalHermesFlight
import app.braid.mobile.ui.chat.MarkRole
import app.braid.mobile.ui.chat.rememberReducedMotion
import app.braid.mobile.ui.computer.ComputerScreen
import app.braid.mobile.ui.connections.ConnectionDetailScreen
import app.braid.mobile.ui.connections.ConnectionsScreen
import app.braid.mobile.ui.documents.DocumentDetailPage
import app.braid.mobile.ui.documents.DocumentEditPage
import app.braid.mobile.ui.documents.DocumentsScreen
import app.braid.mobile.ui.notifications.NotificationsScreen
import app.braid.mobile.ui.project.ProjectDetailPage
import app.braid.mobile.ui.projects.NewProjectScreen
import app.braid.mobile.ui.projects.ProjectsScreen
import app.braid.mobile.ui.providers.ProvidersScreen
import app.braid.mobile.ui.reminders.ReminderPrompts
import app.braid.mobile.ui.scheduled.ScheduledTaskPage
import app.braid.mobile.ui.search.SearchResult
import app.braid.mobile.ui.search.SearchScreen
import app.braid.mobile.ui.search.SearchViewModel
import app.braid.mobile.ui.settings.SettingsLink
import app.braid.mobile.ui.settings.SettingsScreen
import app.braid.mobile.ui.settings.SettingsViewModel
import app.braid.mobile.ui.shell.BraidBottomBar
import app.braid.mobile.ui.shell.ExecutionDrawer
import app.braid.mobile.ui.shell.ExecutionDrawerLayout
import app.braid.mobile.ui.shell.ExecutionDrawerViewModel
import app.braid.mobile.ui.shell.ExecutionReserve
import app.braid.mobile.ui.shell.LocalExecutionReserve
import app.braid.mobile.ui.shell.LocalSectionMenus
import app.braid.mobile.ui.shell.MainTab
import app.braid.mobile.ui.shell.SectionMenuBody
import app.braid.mobile.ui.shell.SectionMenuViewModel
import app.braid.mobile.ui.shell.SectionMenus
import app.braid.mobile.ui.shell.executionDrawerShown
import app.braid.mobile.ui.shell.executionProducerActive
import app.braid.mobile.ui.shell.isSearchMode
import app.braid.mobile.ui.taskdetail.TaskDetailPage
import app.braid.mobile.ui.taskedit.ScheduledTaskFormPage
import app.braid.mobile.ui.taskedit.TaskEditPage
import app.braid.mobile.ui.tasks.TasksScreen
import app.braid.mobile.ui.threads.ThreadConversationPage
import app.braid.mobile.ui.threads.ThreadPage
import app.braid.mobile.ui.threads.ThreadsPage
import app.braid.mobile.ui.vault.VaultScreen
import kotlinx.coroutines.delay

@Composable
fun AppNavHost(
    openTaskId: String? = null,
    onOpenTaskHandled: () -> Unit = {},
    openChat: Boolean = false,
    onOpenChatHandled: () -> Unit = {},
    openRunId: String? = null,
    onOpenRunHandled: () -> Unit = {},
    gate: SessionGateViewModel = hiltViewModel(),
    sectionMenu: SectionMenuViewModel = hiltViewModel(),
    chat: ChatViewModel = hiltViewModel(),
    settings: SettingsViewModel = hiltViewModel(),
    search: SearchViewModel = hiltViewModel(),
    execution: ExecutionDrawerViewModel = hiltViewModel(),
) {
    val session by gate.state.collectAsStateWithLifecycle()
    // Se a leitura inicial do Keystore falhou de forma transitória, tenta de novo ao voltar ao primeiro plano.
    LifecycleResumeEffect(gate) {
        gate.retryRestore()
        onPauseOrDispose { }
    }
    val mode by sectionMenu.mode.collectAsStateWithLifecycle()
    val chatState by chat.state.collectAsStateWithLifecycle()
    // Em segundo plano o chat deixa de reler o pedido em andamento e retoma ao voltar.
    LifecycleResumeEffect(chat) {
        chat.setVisible(true)
        onPauseOrDispose { chat.setVisible(false) }
    }
    val executionState by execution.state.collectAsStateWithLifecycle()
    // A gaveta de execução só relê com o app à vista; a tela dela é a das três abas (abaixo).
    LifecycleResumeEffect(execution) {
        execution.setForeground(true)
        onPauseOrDispose { execution.setForeground(false) }
    }
    // Cada tela reserva no fim da rolagem a altura que a gaveta ocupa agora.
    val executionReserve = remember { ExecutionReserve() }
    val menus = remember { SectionMenus() }
    var menuOpen by rememberSaveable { mutableStateOf(false) }
    // O campo de busca da gaveta tem o foco: é transitório (o teclado não sobrevive à recriação), então não se guarda.
    var searchFocused by remember { mutableStateOf(false) }
    val searching = isSearchMode(menuOpen, searchFocused)
    // "Configurações" do `/configuracoes`: abre dentro do painel do chat, como no web, e o voltar leva ao chat.
    var settingsOpen by rememberSaveable { mutableStateOf(false) }
    // A pesquisa aberta no painel do chat, com o texto que veio depois de `/buscar`; nula, fechada.
    var searchArgument by rememberSaveable { mutableStateOf<String?>(null) }
    // O voo do botão do Hermes entre a barra e o ícone de status do chat ou de um detalhe.
    val flight = remember { HermesFlight() }
    flight.reduced = rememberReducedMotion()
    // Abrir o chat manda o botão voar até o status; fechar o traz de volta, com o painel à vista até o pouso.
    remember(chatState.open) {
        if (chatState.open) flight.chatOpened(marked = chatState.statusShown) else flight.chatClosed()
        chatState.open
    }
    val navController = rememberNavController()
    val destination = navController.currentBackStackEntryAsState().value?.destination
    val currentTab =
        when {
            destination?.hasRoute(TasksRoute::class) == true -> MainTab.Tasks
            destination?.hasRoute(AgendaRoute::class) == true -> MainTab.Agenda
            destination?.hasRoute(DocumentsRoute::class) == true -> MainTab.Documents
            else -> null
        }

    // Trocar de seção, ou sair delas, fecha o menu; o voltar do sistema o fecha antes de qualquer outra coisa.
    // A lista de Execuções (só ela, não o detalhe da thread) mostra a barra com a Agenda marcada e abre a gaveta de filtros das
    // threads pelo mesmo gesto das abas; o web faz o mesmo (`onThreads` do `MobileNavigation`).
    val onThreads = destination?.hasRoute(ThreadsRoute::class) == true
    val markedTab = currentTab ?: MainTab.Agenda.takeIf { onThreads }
    // A gaveta mostra as execuções nas três abas e na lista de Execuções (`markedTab`); o produtor dela fica ligado nas mesmas telas,
    // senão a gaveta ficaria parada, com o estado velho, onde ainda aparece.
    val drawerProducerOn = executionProducerActive(markedTab, signedIn = session is SessionState.SignedIn)
    LaunchedEffect(drawerProducerOn) { execution.setActive(drawerProducerOn) }
    LaunchedEffect(markedTab, onThreads) { menuOpen = false }
    BackHandler(enabled = menuOpen) { menuOpen = false }
    // Fechada a gaveta, a busca não fica "em foco" para a próxima abertura.
    LaunchedEffect(menuOpen) { if (!menuOpen) searchFocused = false }
    // Com o teclado da busca aberto, o primeiro voltar só o recolhe (o teclado costuma tomar o voltar antes); a gaveta fica.
    val focusManager = LocalFocusManager.current
    val keyboard = LocalSoftwareKeyboardController.current
    BackHandler(enabled = searching) {
        focusManager.clearFocus()
        keyboard?.hide()
    }
    // O voltar do sistema fecha o chat antes do resto.
    BackHandler(enabled = chatState.open) { chat.close() }
    BackHandler(enabled = chatState.open && settingsOpen) { settingsOpen = false }
    BackHandler(enabled = chatState.open && searchArgument != null) { searchArgument = null }
    // Fechar o chat (aba, voltar, sessão perdida) fecha também as configurações que estavam nele.
    LaunchedEffect(chatState.open) {
        if (!chatState.open) {
            settingsOpen = false
            searchArgument = null
        }
    }

    // Quem a navegação já levou à sua tela (`sessionArrival`); sobrevive à Activity recriada.
    var routed by rememberSaveable { mutableStateOf<String?>(null) }
    LaunchedEffect(session) {
        val arrival = sessionArrival(session, routed) ?: return@LaunchedEffect
        routed = arrival.who
        if (session == SessionState.SignedOut) chat.close()
        navController.navigate(arrival.target) {
            popUpTo(navController.graph.id) { inclusive = true }
            launchSingleTop = true
        }
    }

    // Os comandos "/" do chat e os atalhos da tela inicial (ADR 0106).
    val commands =
        remember(navController) {
            val openFromChat = { route: Any ->
                chat.close()
                // Com a tela já à vista, só o chat se fecha.
                if (navController.currentBackStackEntry?.destination?.hasRoute(route::class) != true) navController.navigate(route)
            }
            ChatCommandHandlers(
                mapOf<ChatCommand, (String) -> Unit>(
                    // `/tarefa comprar pão` abre a criação com o título já preenchido; o chat fecha para mostrá-la.
                    ChatCommand.Task to { argument ->
                        chat.close()
                        navController.navigate(TaskEditRoute(name = argument.ifBlank { null }))
                    },
                    // `/nota ideias` abre a criação do artefato já com o nome; o chat fecha para a tela aparecer.
                    ChatCommand.Document to { argument ->
                        chat.close()
                        navController.navigate(NewDocumentRoute(argument.trim().ifEmpty { null }))
                    },
                    // As configurações abrem dentro do painel do chat, como no web.
                    // `/buscar viagem` abre a pesquisa no painel do chat, já buscando o texto.
                    ChatCommand.Search to { argument -> searchArgument = argument },
                    ChatCommand.Settings to { _ -> settingsOpen = true },
                    // `/notificacoes` troca o chat pelo feed; o voltar da tela o reabre.
                    ChatCommand.Notifications to {
                        chat.close()
                        navController.navigate(NotificationsRoute)
                    },
                    // `/app_theme` troca o tema sem sair do chat; o argumento é o tema escolhido na lista.
                    ChatCommand.Theme to { argument -> ThemeChoice.fromCode(argument)?.let(settings::selectTheme) },
                    // `/projects` abre o projeto escolhido na lista.
                    ChatCommand.Projects to { argument ->
                        chat.close()
                        navController.navigate(ProjectDetailRoute(argument))
                    },
                ) + COMMAND_SCREENS.mapValues { (_, route) -> { _: String -> openFromChat(route) } },
            )
        }
    val links =
        remember(navController) {
            ChatEntityLinks(
                // Os registros que a resposta tocou abrem o detalhe da tarefa; com o dessa tarefa já à vista, só o chat se fecha.
                openTask = { id ->
                    val current = navController.currentBackStackEntry
                    val showing =
                        current?.destination?.hasRoute(TaskDetailRoute::class) == true && current.toRoute<TaskDetailRoute>().taskId == id
                    if (!showing) navController.navigate(TaskDetailRoute(id))
                },
                // O link "Execuções" do topo do chat abre a lista de threads; com ela já à vista, só o chat se fecha.
                openThreads = {
                    val showing = navController.currentBackStackEntry?.destination?.hasRoute(ThreadsRoute::class) == true
                    if (!showing) navController.navigate(ThreadsRoute)
                },
                openDocument = { navController.navigate(DocumentDetailRoute(it)) },
                // O cartão da tarefa agendada abre a thread dela.
                openThread = { navController.navigate(ThreadRoute(it)) },
                // O atalho da conversa para a tela; com ela já à vista, só o chat se fecha.
                openComputer = {
                    val showing = navController.currentBackStackEntry?.destination?.hasRoute(ComputerRoute::class) == true
                    if (!showing) navController.navigate(ComputerRoute(fromChat = true))
                },
                // O atalho dos erros do modelo da pessoa e da falta de provedor: "Provedores" (o modelo aposentado vai para "Agentes"), e o voltar reabre o chat.
                openModels = { target ->
                    val destination = navController.currentBackStackEntry?.destination
                    when (target) {
                        ModelSettingsTarget.Providers ->
                            if (destination?.hasRoute(ProvidersRoute::class) !=
                                true
                            ) {
                                navController.navigate(ProvidersRoute(fromChat = true))
                            }
                        ModelSettingsTarget.Agents ->
                            if (destination?.hasRoute(AgentsRoute::class) != true) navController.navigate(AgentsRoute(fromChat = true))
                    }
                },
            )
        }

    // Tocar numa notificação de lembrete abre o detalhe da tarefa por cima da Agenda, depois de entrar.
    LaunchedEffect(session, openTaskId) {
        if (openTaskId != null && session is SessionState.SignedIn) {
            navController.navigate(TaskDetailRoute(openTaskId))
            onOpenTaskHandled()
        }
    }

    // "Ver o pedido de aprovação" do painel do assistente abre a execução que pediu, onde está o cartão.
    LaunchedEffect(session, openRunId) {
        if (openRunId != null && session is SessionState.SignedIn) {
            navController.navigate(AgentRunRoute(openRunId))
            onOpenRunHandled()
        }
    }

    // O gesto do assistente do sistema abre o chat depois de entrar; sem sessão, o pedido se perde em vez de abrir o chat
    // no próximo login.
    LaunchedEffect(session, openChat) {
        if (!openChat) return@LaunchedEffect
        when (session) {
            is SessionState.SignedIn -> {
                // O gesto do assistente sempre começa uma conversa nova, mesmo com o chat já aberto.
                chat.startNewConversation()
                if (!chatState.open) chat.open()
                onOpenChatHandled()
            }
            SessionState.SignedOut -> onOpenChatHandled()
            SessionState.Unknown -> Unit
        }
    }

    // A barra avisa ao voo quando aparece ou sai (entrar num detalhe a esconde).
    SideEffect { flight.barChanged(markedTab != null) }
    // A barra que sai se apaga em `barAway` (Motion); voltando de um detalhe, reaparece depois que o botão começa a voltar.
    val barAlpha = remember { Animatable(1f) }
    var lastTab by remember { mutableStateOf(markedTab) }
    if (markedTab != null) SideEffect { lastTab = markedTab }
    val undocking = flight.current?.kind == FlightKind.Undock
    // No detalhe a barra sai, menos com o chat aberto por cima ("Continuar de onde parou" da tarefa de chat): aí ela
    // volta, com o botão que fecha o chat, como em qualquer tela. O web faz o mesmo (`shell.module.css`).
    val barShown = markedTab != null || chatState.open
    LaunchedEffect(barShown, undocking) {
        when {
            !barShown -> barAlpha.animateTo(0f, tween(BAR_AWAY_MS))
            undocking -> {
                barAlpha.snapTo(0f)
                delay(BAR_RETURN_DELAY_MS)
                barAlpha.animateTo(1f, tween(BAR_RETURN_MS))
            }
            else -> barAlpha.snapTo(1f)
        }
    }
    // O painel do chat entra `flightLandDelay` (Motion) depois de o botão partir e, na volta, se apaga enquanto ele voa.
    val panelFlight = flight.current?.takeIf { it.role == MarkRole.Chat }
    val panelAlpha = remember(panelFlight?.serial) { Animatable(if (panelFlight?.kind == FlightKind.Out) 0f else 1f) }
    LaunchedEffect(panelFlight?.serial) {
        when (panelFlight?.kind) {
            FlightKind.Out -> {
                delay(PANEL_ENTER_DELAY_MS)
                panelAlpha.animateTo(1f, tween(PANEL_ENTER_MS))
            }
            FlightKind.Back -> panelAlpha.animateTo(0f, tween(PANEL_AWAY_MS))
            else -> Unit
        }
    }
    val chatShown = chatState.open || panelFlight?.kind == FlightKind.Back

    CompositionLocalProvider(
        LocalSectionMenus provides menus,
        LocalEntitiesChanged provides chat.entitiesChanged,
        LocalHermesFlight provides flight,
        LocalExecutionReserve provides executionReserve,
    ) {
        Box(Modifier.fillMaxSize()) {
            NavHost(
                navController = navController,
                startDestination = LoginRoute,
                // O padrão do Navigation é um fade de 700 ms; aqui, esse tempo de desenho na escala do Motion, na entrada, na saída e na volta.
                enterTransition = { fadeIn(tween(NAV_FADE_MS)) },
                exitTransition = { fadeOut(tween(NAV_FADE_MS)) },
                popEnterTransition = { fadeIn(tween(NAV_FADE_MS)) },
                popExitTransition = { fadeOut(tween(NAV_FADE_MS)) },
            ) {
                // O erro do modelo numa execução ou thread: "Agentes" para o modelo aposentado, "Provedores" para o resto; o voltar volta à tela.
                val openModelSettingsFromScreen: (ModelSettingsTarget) -> Unit = { target ->
                    navController.navigate(
                        when (target) {
                            ModelSettingsTarget.Providers -> ProvidersRoute(fromScreen = true)
                            ModelSettingsTarget.Agents -> AgentsRoute(fromScreen = true)
                        },
                    )
                }
                composable<LoginRoute> { if (session !is SessionState.Unknown) LoginScreen() }
                composable<AgendaRoute> {
                    AgendaScreen(
                        onOpenTask = { navController.navigate(TaskDetailRoute(it)) },
                        // Tocar numa janela livre abre o chat numa conversa nova, com a janela anexada.
                        onPlanFreeWindow = {
                            menuOpen = false
                            chat.openWithFreeWindow(it)
                        },
                    )
                }
                composable<TaskDetailRoute> {
                    TaskDetailPage(
                        onBack = { navController.popBackStack() },
                        onOpenTask = { navController.navigate(TaskDetailRoute(it)) },
                        onOpenArtifact = { navController.navigate(DocumentDetailRoute(it)) },
                        onOpenProject = { navController.navigate(ProjectDetailRoute(it)) },
                        onEdit = { navController.navigate(TaskEditRoute(taskId = it)) },
                        onOpenModels = { navController.navigate(ProvidersRoute(fromScreen = true)) },
                    )
                }
                composable<TaskEditRoute> {
                    TaskEditPage(
                        onLeave = { navController.popBackStack() },
                        // A tarefa agendada criada pelo formulário de tarefa abre a thread dela (o id é o mesmo) no lugar do formulário.
                        onScheduledCreated = { id ->
                            navController.navigate(ThreadRoute(id)) {
                                popUpTo<TaskEditRoute> {
                                    inclusive =
                                        true
                                }
                            }
                        },
                    )
                }
                composable<ScheduledTaskEditRoute> { ScheduledTaskFormPage(onLeave = { navController.popBackStack() }) }
                composable<ScheduledTaskNewRoute> {
                    ScheduledTaskFormPage(
                        onLeave = { navController.popBackStack() },
                        // Criada, a tela abre a thread dela (o id da tarefa é o da thread) no lugar do formulário.
                        onCreated = { id ->
                            navController.navigate(ThreadRoute(id)) {
                                popUpTo<ScheduledTaskNewRoute> {
                                    inclusive =
                                        true
                                }
                            }
                        },
                    )
                }
                composable<ScheduledTaskRoute> {
                    ScheduledTaskPage(
                        onBack = { navController.popBackStack() },
                        onOpenRun = { navController.navigate(AgentRunRoute(it)) },
                        onOpenProject = { navController.navigate(ProjectDetailRoute(it)) },
                        onEdit = { navController.navigate(ScheduledTaskEditRoute(it)) },
                        onOpenModels = { navController.navigate(ProvidersRoute(fromScreen = true)) },
                        // Excluída, as execuções vão junto: voltar poderia cair numa delas.
                        onDeleted = {
                            if (!navController.popBackStack<ThreadsRoute>(inclusive = false)) {
                                navController.navigate(ThreadsRoute) { popUpTo<ScheduledTaskRoute> { inclusive = true } }
                            }
                        },
                    )
                }
                composable<ThreadsRoute> {
                    ThreadsPage(
                        onBack = { navController.popBackStack() },
                        onOpen = { navController.navigate(ThreadRoute(it)) },
                        onNewScheduled = { navController.navigate(ScheduledTaskNewRoute) },
                        onNewConversation = {
                            menuOpen = false
                            chat.startNewConversation()
                            chat.open()
                        },
                    )
                }
                composable<ThreadRoute> {
                    ThreadPage(
                        onBack = { navController.popBackStack() },
                        onOpenRun = { navController.navigate(AgentRunRoute(it)) },
                        onOpenProject = { navController.navigate(ProjectDetailRoute(it)) },
                        // A thread de chat abre o chat com a conversa carregada, no turno da execução e com o foco no "Responder"; as
                        // outras abrem a conversa de leitura, no bloco da execução (a âncora da rota).
                        onOpenConversation = { target ->
                            when (target) {
                                is ConversationTarget.Chat -> {
                                    menuOpen = false
                                    chat.openConversation(target.threadId, target.runId, target.focus)
                                    chat.open()
                                }
                                is ConversationTarget.Reading ->
                                    navController.navigate(ThreadConversationRoute(target.threadId, target.runId))
                            }
                        },
                        // "Editar rotina" do menu da barra: o formulário da tarefa agendada (o id da tarefa é o da thread).
                        onEditScheduled = { navController.navigate(ScheduledTaskEditRoute(it)) },
                    )
                }
                composable<ThreadConversationRoute> {
                    ThreadConversationPage(
                        onBack = { navController.popBackStack() },
                        onOpenComputer = { navController.navigate(ComputerRoute()) },
                        onOpenModels = openModelSettingsFromScreen,
                        // A thread de chat não abre a leitura: a tela sai e o chat abre com a conversa, na tela de onde se veio.
                        onOpenConversation = { conversationId, runId, focus ->
                            menuOpen = false
                            chat.openConversation(conversationId, runId, focus)
                            chat.open()
                            navController.popBackStack()
                        },
                    )
                }
                composable<AgentRunRoute> {
                    AgentRunPage(
                        onBack = { navController.popBackStack() },
                        onOpenProject = { navController.navigate(ProjectDetailRoute(it)) },
                        onOpenScheduled = { navController.navigate(ScheduledTaskRoute(it)) },
                        onOpenComputer = { navController.navigate(ComputerRoute()) },
                        onOpenModels = openModelSettingsFromScreen,
                    )
                }
                composable<TasksRoute> {
                    TasksScreen(
                        onNewTask = { navController.navigate(TaskEditRoute()) },
                        onOpenTask = { navController.navigate(TaskDetailRoute(it)) },
                        onOpenCard = { navController.navigate(TaskDetailRoute(it.id)) },
                        onOpenRuns = { navController.navigate(ThreadsRoute) },
                    )
                }
                composable<DocumentsRoute> { DocumentsScreen(onOpenDocument = { navController.navigate(DocumentDetailRoute(it)) }) }
                composable<DocumentDetailRoute> {
                    DocumentDetailPage(
                        onBack = { navController.popBackStack() },
                        onOpenTask = { navController.navigate(TaskDetailRoute(it)) },
                        onOpenProject = { navController.navigate(ProjectDetailRoute(it)) },
                        onEdit = { navController.navigate(EditDocumentRoute(it)) },
                        onOpenModels = { navController.navigate(ProvidersRoute(fromScreen = true)) },
                        // Excluído, o artefato some: volta para a lista, não para a leitura dele.
                        onDeleted = { navController.openTab(MainTab.Documents) },
                    )
                }
                composable<ProjectDetailRoute> {
                    // O nome do voltar diz de onde se veio, como no web (`projectBackLink`): o artefato, "Projetos" ou a tarefa.
                    val origin = remember { navController.previousBackStackEntry?.destination }
                    ProjectDetailPage(
                        backDescription =
                            when {
                                origin?.hasRoute(DocumentDetailRoute::class) == true -> "Voltar para o artefato"
                                origin?.hasRoute(ProjectsRoute::class) == true -> ProjectsTexts.BACK_TO_PROJECTS
                                else -> "Voltar para a tarefa"
                            },
                        onBack = { navController.popBackStack() },
                        onOpenTask = { navController.navigate(TaskDetailRoute(it)) },
                        onOpenArtifact = { navController.navigate(DocumentDetailRoute(it)) },
                        onOpenProviders = { navController.navigate(ProvidersRoute(fromScreen = true)) },
                    )
                }
                composable<NotificationsRoute> {
                    NotificationsScreen(
                        onBack = {
                            navController.popBackStack()
                            chat.open()
                        },
                        onOpenTask = { navController.navigate(TaskDetailRoute(it)) },
                    )
                }
                // O voltar de uma tela aberta por Configurações volta onde a pessoa estava: elas, dentro do chat.
                val backToSettings: () -> Unit = {
                    navController.popBackStack()
                    chat.open()
                    settingsOpen = true
                }
                // O voltar de uma tela aberta pelo chat (um comando da barra "/", um atalho da conversa) reabre o chat.
                val backToChat: () -> Unit = {
                    navController.popBackStack()
                    chat.open()
                }
                val openProvidersFromScreen = { navController.navigate(ProvidersRoute(fromScreen = true)) }
                composable<ConnectionsRoute> { entry ->
                    val route = entry.toRoute<ConnectionsRoute>()
                    ConnectionsScreen(
                        onBack = {
                            when {
                                route.fromScreen -> navController.popBackStack()
                                route.fromChat -> backToChat()
                                else -> backToSettings()
                            }
                        },
                        onOpenToolkit = { slug -> navController.navigate(ConnectionDetailRoute(slug)) },
                    )
                }
                composable<ComputerRoute> { entry ->
                    val route = entry.toRoute<ComputerRoute>()
                    ComputerScreen(
                        onBack = {
                            when {
                                route.fromSettings -> backToSettings()
                                else -> {
                                    navController.popBackStack()
                                    if (route.fromChat) chat.open()
                                }
                            }
                        },
                    )
                }
                composable<AgentsRoute> { entry ->
                    val route = entry.toRoute<AgentsRoute>()
                    AgentsScreen(
                        onOpenProviders = openProvidersFromScreen,
                        onBack = {
                            when {
                                route.fromScreen -> navController.popBackStack()
                                route.fromChat -> backToChat()
                                else -> backToSettings()
                            }
                        },
                    )
                }
                composable<ProvidersRoute> { entry ->
                    val route = entry.toRoute<ProvidersRoute>()
                    ProvidersScreen(
                        onBack = {
                            when {
                                route.fromScreen -> navController.popBackStack()
                                route.fromChat -> backToChat()
                                else -> backToSettings()
                            }
                        },
                    )
                }
                composable<VaultRoute> { entry ->
                    VaultScreen(
                        onBack = if (entry.toRoute<VaultRoute>().fromChat) backToChat else backToSettings,
                        onOpenProviders = openProvidersFromScreen,
                        onOpenConnections = { navController.navigate(ConnectionsRoute(fromScreen = true)) },
                    )
                }
                composable<ProjectsRoute> { entry ->
                    ProjectsScreen(
                        onBack = if (entry.toRoute<ProjectsRoute>().fromChat) backToChat else backToSettings,
                        onNewProject = { navController.navigate(NewProjectRoute) },
                        onOpenProject = { navController.navigate(ProjectDetailRoute(it)) },
                    )
                }
                composable<NewProjectRoute> {
                    NewProjectScreen(
                        onBack = { navController.popBackStack() },
                        // Criado, os detalhes tomam o lugar do formulário: o voltar deles leva a "Projetos".
                        onOpenProject = { id ->
                            navController.navigate(ProjectDetailRoute(id)) { popUpTo<NewProjectRoute> { inclusive = true } }
                        },
                    )
                }
                composable<ConnectionDetailRoute> {
                    ConnectionDetailScreen(onBack = { navController.popBackStack() })
                }
                composable<NewDocumentRoute> {
                    DocumentEditPage(
                        // Criado, abre a leitura no lugar do formulário; descartar volta para a lista.
                        onSaved = { id ->
                            navController.navigate(DocumentDetailRoute(id)) { popUpTo<NewDocumentRoute> { inclusive = true } }
                        },
                        onDiscard = { navController.openTab(MainTab.Documents) },
                    )
                }
                composable<EditDocumentRoute> {
                    DocumentEditPage(
                        // Salvo, a leitura é lida de novo: troca a que estava por baixo; descartar volta a ela.
                        onSaved = { id ->
                            navController.navigate(DocumentDetailRoute(id)) { popUpTo<DocumentDetailRoute> { inclusive = true } }
                        },
                        onDiscard = { navController.popBackStack() },
                    )
                }
            }
            if (chatShown) {
                ChatOverlay(chat, commands, links, Modifier.graphicsLayer { alpha = panelAlpha.value })
                if (settingsOpen) {
                    SettingsScreen(
                        settings,
                        onBack = { settingsOpen = false },
                        // A tela da linha troca o chat; o voltar dela reabre as Configurações.
                        onOpen = { link ->
                            chat.close()
                            when (link) {
                                SettingsLink.Computer -> navController.navigate(ComputerRoute(fromSettings = true))
                                SettingsLink.Projects -> navController.navigate(ProjectsRoute())
                                SettingsLink.Connections -> navController.navigate(ConnectionsRoute())
                                SettingsLink.Agents -> navController.navigate(AgentsRoute())
                                SettingsLink.Providers -> navController.navigate(ProvidersRoute())
                                SettingsLink.Vault -> navController.navigate(VaultRoute())
                            }
                        },
                    )
                }
                searchArgument?.let { argument ->
                    SearchScreen(
                        search,
                        argument = argument,
                        onBack = { searchArgument = null },
                        // Um resultado abre o detalhe; o chat fecha para mostrá-lo.
                        onOpen = { result ->
                            chat.close()
                            when (result) {
                                is SearchResult.Task -> navController.navigate(TaskDetailRoute(result.id))
                                is SearchResult.Document -> navController.navigate(DocumentDetailRoute(result.id))
                            }
                        },
                    )
                }
            }
            if (session is SessionState.SignedIn) ReminderPrompts(Modifier.align(Alignment.TopCenter))
            val barTab = markedTab ?: (lastTab ?: MainTab.entries.first()).takeIf { barAlpha.value > 0f }
            if (barTab != null) {
                if (menuOpen && markedTab != null) {
                    // Tocar fora do menu o fecha; o scrim não pinta nada.
                    Box(
                        Modifier
                            .fillMaxSize()
                            .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null, role = Role.Button) {
                                menuOpen = false
                            },
                    )
                }
                val model = if (onThreads) menus.threads else menus[barTab]
                BraidBottomBar(
                    current = barTab,
                    menuOpen = menuOpen,
                    searching = searching,
                    // Busca, ficha ou, nos artefatos, o executor escolhido (Você ou Agentes) acendem o ponto da aba.
                    filtered = model?.filtered == true || (barTab == MainTab.Documents && mode != ViewMode.All),
                    onSelectTab = { tab ->
                        when {
                            // Com o chat aberto, o toque numa aba só o fecha (e navega, se for outra).
                            chatState.open -> {
                                chat.close()
                                if (tab != currentTab) navController.openTab(tab)
                            }
                            // Tocar na aba já selecionada abre ou fecha o menu; em outra, só navega.
                            tab == barTab -> menuOpen = !menuOpen
                            else -> navController.openTab(tab)
                        }
                    },
                    bot = chatState.bot,
                    chatOpen = chatState.open,
                    onAgent = {
                        if (chatState.open) {
                            chat.close()
                        } else {
                            menuOpen = false
                            chat.open()
                        }
                    },
                    modifier = Modifier.align(Alignment.BottomCenter).graphicsLayer { alpha = barAlpha.value },
                    menu = {
                        SectionMenuBody(
                            tab = barTab,
                            title = if (onThreads) "Execuções" else barTab.label,
                            model = model,
                            mode = mode,
                            open = menuOpen,
                            onSelectMode = sectionMenu::select,
                            onClose = { menuOpen = false },
                            searching = searching,
                            onSearchingChange = { searchFocused = it },
                        )
                    },
                )
            }
            // A gaveta de execução, acima da barra e por cima do degradê dela; nas três abas, com a mesma altura.
            ExecutionDrawer(
                state = executionState,
                // Também na lista de Execuções (barTab é a Agenda ali): o "Em andamento" saiu do topo dela e mora na gaveta.
                shown = executionDrawerShown(barTab, executionState.runs.isNotEmpty(), chatState.open, menuOpen),
                reserve = executionReserve,
                onSetMode = execution::setMode,
                // Toda linha da gaveta é uma conversa em andamento: tocar nela abre o chat com ela carregada, como o web.
                onOpenRun = { run ->
                    menuOpen = false
                    chat.openConversation(run.id)
                    chat.open()
                },
                modifier =
                    Modifier
                        .align(Alignment.BottomCenter)
                        .navigationBarsPadding()
                        .padding(bottom = ExecutionDrawerLayout.NavigationHeight)
                        .graphicsLayer { alpha = barAlpha.value },
            )
            // Por cima de tudo, o disco que voa entre a barra e o ícone de status.
            HermesFlyer(flight, chatState.bot)
        }
    }
}

/** As telas que um comando da barra "/" abre; o voltar delas reabre o chat, menos o das Execuções. */
private val COMMAND_SCREENS: Map<ChatCommand, Any> =
    mapOf(
        ChatCommand.Resume to ThreadsRoute,
        ChatCommand.Providers to ProvidersRoute(fromChat = true),
        ChatCommand.Connections to ConnectionsRoute(fromChat = true),
        ChatCommand.Agents to AgentsRoute(fromChat = true),
        ChatCommand.Computer to ComputerRoute(fromChat = true),
        ChatCommand.Vault to VaultRoute(fromChat = true),
        ChatCommand.Repositories to ProjectsRoute(fromChat = true),
    )

/** O fade padrão do Navigation (700 ms no desenho), só do Android, na escala do Motion. */
private val NAV_FADE_MS = Motion.ms(700)
private const val BAR_AWAY_MS = Motion.BAR_AWAY_MS
private const val BAR_RETURN_DELAY_MS = Motion.BAR_RETURN_DELAY_MS.toLong()
private const val BAR_RETURN_MS = Motion.BAR_RETURN_MS
private const val PANEL_ENTER_DELAY_MS = Motion.FLIGHT_LAND_DELAY_MS.toLong()
private const val PANEL_ENTER_MS = Motion.FLIGHT_LAND_MS
private const val PANEL_AWAY_MS = Motion.PANEL_AWAY_MS

/** Trocar de seção desfaz o que está acima da Agenda: dela o voltar sai do app, das outras volta a ela. */
private fun NavHostController.openTab(tab: MainTab) {
    val route: Any =
        when (tab) {
            MainTab.Tasks -> TasksRoute
            MainTab.Agenda -> AgendaRoute
            MainTab.Documents -> DocumentsRoute
        }
    navigate(route) {
        popUpTo<AgendaRoute> { inclusive = false }
        launchSingleTop = true
    }
}
