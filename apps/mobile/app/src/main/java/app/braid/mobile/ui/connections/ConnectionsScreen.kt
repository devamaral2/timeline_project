package app.braid.mobile.ui.connections

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.BraidPullToRefresh
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.core.network.thirdPartyImageLoader
import app.braid.mobile.domain.connections.Connection
import app.braid.mobile.domain.connections.ConnectionStatus
import app.braid.mobile.domain.connections.Toolkit
import app.braid.mobile.domain.connections.detailLine
import app.braid.mobile.ui.documents.openOutside
import app.braid.mobile.ui.settings.SettingsIcons
import app.braid.mobile.ui.taskdetail.DetailTopBar
import app.braid.mobile.ui.taskdetail.Message
import app.braid.mobile.ui.taskdetail.Section
import coil3.compose.SubcomposeAsyncImage

private val ButtonShape = RoundedCornerShape(8.dp)
private val LogoShape = RoundedCornerShape(8.dp)
private val LogoSize = 32.dp

/**
 * "Conexões" (Configurações > Conexões): as contas de serviços externos que a pessoa liga no Composio para os agentes
 * usarem. "Conectar" abre o Connect Link do Composio no navegador; ao voltar para o app as contas são lidas de novo.
 */
@Composable
fun ConnectionsScreen(
    onBack: () -> Unit,
    viewModel: ConnectionsViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val context = LocalContext.current
    LaunchedEffect(viewModel) { viewModel.links.collect { openOutside(context, it) } }
    // O Composio abre por cima do app: ao voltar, a conta nova (ou renovada) já aparece.
    LifecycleResumeEffect(viewModel) {
        viewModel.onResume()
        onPauseOrDispose { viewModel.onPause() }
    }
    ConnectionsContent(
        state = state,
        onBack = onBack,
        onRefresh = viewModel::refresh,
        onQuery = viewModel::setQuery,
        onConnect = viewModel::connect,
        onDisconnect = viewModel::disconnect,
    )
}

@Composable
fun ConnectionsContent(
    state: ConnectionsUiState,
    onBack: () -> Unit,
    onRefresh: () -> Unit,
    onQuery: (String) -> Unit,
    onConnect: (String) -> Unit,
    onDisconnect: (Connection) -> Unit,
) {
    Column(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.statusBars)
            .imePadding()
            .semantics { contentDescription = "Conexões" },
    ) {
        DetailTopBar(title = "CONFIGURAÇÕES", onBack = onBack, backDescription = "Voltar para as configurações")
        BraidPullToRefresh(
            refreshing = state.refreshing,
            onRefresh = onRefresh,
            modifier = Modifier.fillMaxWidth().weight(1f),
            enabled = state.phase != ConnectionsPhase.Loading,
        ) {
            Column(
                Modifier
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState())
                    .padding(start = 20.dp, end = 20.dp, top = 6.dp, bottom = 24.dp)
                    .navigationBarsPadding(),
                verticalArrangement = Arrangement.spacedBy(20.dp),
            ) {
                Heading()
                when (state.phase) {
                    ConnectionsPhase.Loading -> Message("Carregando conexões…")
                    ConnectionsPhase.Failed -> Message("Não foi possível carregar as conexões. Tente novamente.", alert = true)
                    ConnectionsPhase.Unconfigured ->
                        Message("O Composio não está configurado neste servidor: falta a chave do projeto (COMPOSIO_API_KEY).")
                    ConnectionsPhase.Ready -> Body(state, onQuery, onConnect, onDisconnect)
                }
            }
        }
    }
}

/** O "Composio" em mono pequeno, o título "Conexões" e a frase de apresentação. */
@Composable
private fun Heading() {
    val scheme = MaterialTheme.colorScheme
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            text = "COMPOSIO",
            color = scheme.onSurfaceVariant,
            fontFamily = BraidMonoFont,
            fontSize = 12.sp,
            lineHeight = 16.sp,
            letterSpacing = 0.1.em,
        )
        Text(
            text = "Conexões",
            modifier = Modifier.semantics { heading() },
            color = scheme.onBackground,
            style = MaterialTheme.typography.headlineLarge.copy(fontWeight = FontWeight.Normal, lineHeight = 36.sp),
        )
        Text(
            text =
                "Ligue suas contas de serviços externos para os agentes usarem. " +
                    "A autorização acontece no Composio; o app nunca vê a sua senha.",
            color = scheme.onSurfaceVariant,
            fontSize = 14.sp,
            lineHeight = 20.sp,
        )
    }
}

@Composable
private fun Body(
    state: ConnectionsUiState,
    onQuery: (String) -> Unit,
    onConnect: (String) -> Unit,
    onDisconnect: (Connection) -> Unit,
) {
    state.notice?.let { Notice(it) }
    val idle = state.busy == null
    Section("Conectadas", count = state.connections.size.toString()) {
        if (state.connections.isEmpty()) {
            EmptyLine("Nenhuma conta conectada ainda.")
        } else {
            Column {
                state.connections.forEach { connection ->
                    ConnectionRow(connection, state, idle, onConnect, onDisconnect)
                    HorizontalDivider(color = MaterialTheme.colorScheme.outline)
                }
            }
        }
    }
    Section("Adicionar conexão") {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            SearchField(state.query, onQuery)
            val toolkits = state.toolkits
            when {
                state.searchFailed -> EmptyLine(CONNECTIONS_FAILURE, alert = true)
                toolkits == null -> EmptyLine("Carregando serviços…")
                toolkits.isEmpty() -> EmptyLine("Nenhum serviço encontrado.")
                else ->
                    Column {
                        toolkits.forEach { toolkit ->
                            ToolkitRow(toolkit, connected = toolkit.slug in state.connectedSlugs, state.busy, idle, onConnect)
                            HorizontalDivider(color = MaterialTheme.colorScheme.outline)
                        }
                    }
            }
        }
    }
}

@Composable
private fun Notice(notice: ConnectionsNotice) {
    Text(
        text = notice.text,
        modifier = Modifier.semantics { liveRegion = if (notice.ok) LiveRegionMode.Polite else LiveRegionMode.Assertive },
        color = if (notice.ok) braidTokens().success else MaterialTheme.colorScheme.error,
        fontSize = 13.sp,
        lineHeight = 18.sp,
    )
}

@Composable
private fun EmptyLine(
    text: String,
    alert: Boolean = false,
) {
    Text(
        text,
        modifier =
            Modifier.padding(vertical = 12.dp).semantics {
                if (alert) liveRegion = LiveRegionMode.Assertive
            },
        color = if (alert) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
        fontSize = 14.sp,
        lineHeight = 20.sp,
    )
}

/** Uma conta: o logo, o nome, "apelido · situação" e, embaixo, "Reconectar" (se não está ativa) e "Desconectar". */
@Composable
private fun ConnectionRow(
    connection: Connection,
    state: ConnectionsUiState,
    idle: Boolean,
    onConnect: (String) -> Unit,
    onDisconnect: (Connection) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val name = connection.toolkit.name
    val confirming = state.confirming == connection.id
    val flawed = connection.status != ConnectionStatus.Active
    Column(Modifier.fillMaxWidth().padding(vertical = 11.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            ToolkitLogo(connection.toolkit)
            Column(Modifier.weight(1f)) {
                Text(name, color = scheme.onBackground, fontSize = 15.sp, lineHeight = 22.sp, fontWeight = FontWeight.Medium)
                Text(
                    connection.detailLine(),
                    color = if (flawed) scheme.error else scheme.onSurfaceVariant,
                    fontFamily = BraidMonoFont,
                    fontSize = 12.sp,
                    lineHeight = 18.sp,
                )
            }
        }
        Row(Modifier.padding(start = LogoSize + 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (flawed) {
                ActionButton(label = "Reconectar", enabled = idle, onClick = { onConnect(connection.toolkit.slug) })
            }
            ActionButton(
                label =
                    when {
                        state.busy == connection.id -> "Desconectando…"
                        confirming -> "Confirmar"
                        else -> "Desconectar"
                    },
                description = if (confirming) "Confirmar desconexão de $name" else "Desconectar $name",
                enabled = idle,
                danger = true,
                onClick = { onDisconnect(connection) },
            )
        }
    }
}

/** Um serviço do catálogo: o logo, o nome, a descrição e o botão "Conectar" (ou "Outra conta" se já há uma conta). */
@Composable
private fun ToolkitRow(
    toolkit: Toolkit,
    connected: Boolean,
    busy: String?,
    idle: Boolean,
    onConnect: (String) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    Row(
        Modifier.fillMaxWidth().padding(vertical = 11.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        ToolkitLogo(toolkit)
        Column(Modifier.weight(1f)) {
            Text(toolkit.name, color = scheme.onBackground, fontSize = 15.sp, lineHeight = 22.sp, fontWeight = FontWeight.Medium)
            toolkit.description?.let {
                Text(
                    it,
                    color = scheme.onSurfaceVariant,
                    fontSize = 12.sp,
                    lineHeight = 18.sp,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        ActionButton(
            label =
                when {
                    busy == toolkit.slug -> "Abrindo…"
                    connected -> "Outra conta"
                    else -> "Conectar"
                },
            description = (if (connected) "Conectar outra conta de " else "Conectar ") + toolkit.name,
            enabled = idle,
            primary = true,
            onClick = { onConnect(toolkit.slug) },
        )
    }
}

/** O logo do serviço, ou a inicial num quadrado arredondado quando o Composio não tem um (ou ele não carrega). */
@Composable
private fun ToolkitLogo(toolkit: Toolkit) {
    val initial: @Composable () -> Unit = {
        Box(
            Modifier.size(LogoSize).clip(LogoShape).background(MaterialTheme.colorScheme.surfaceVariant),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                toolkit.name.take(1).uppercase(),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold,
            )
        }
    }
    val logo = toolkit.logo
    if (logo == null) {
        Box(Modifier.clearAndSetSemantics {}) { initial() }
        return
    }
    SubcomposeAsyncImage(
        model = logo,
        imageLoader = thirdPartyImageLoader(LocalContext.current),
        contentDescription = null,
        contentScale = ContentScale.Fit,
        modifier = Modifier.size(LogoSize).clip(LogoShape).clearAndSetSemantics {},
        loading = { initial() },
        error = { initial() },
    )
}

/** Um botão pequeno de borda fina; o primário leva o plugue e a cor da marca, o perigoso o vermelho do erro. */
@Composable
private fun ActionButton(
    label: String,
    enabled: Boolean,
    onClick: () -> Unit,
    description: String = label,
    primary: Boolean = false,
    danger: Boolean = false,
) {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    val tint =
        when {
            danger -> scheme.error
            primary -> tokens.brand
            else -> scheme.onBackground
        }
    Row(
        Modifier
            .heightIn(min = 40.dp)
            .alpha(if (enabled) 1f else DISABLED_ALPHA)
            .background(if (primary) tokens.brandSoft else Color.Transparent, ButtonShape)
            .border(1.dp, if (primary) tokens.brand else scheme.outline, ButtonShape)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = 12.dp)
            .semantics { contentDescription = description },
        horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (primary) SvgIcon(SettingsIcons.plug, size = 16.dp, color = tint, modifier = Modifier.clearAndSetSemantics {})
        Text(label, color = tint, fontSize = 13.sp, lineHeight = 18.sp, fontWeight = FontWeight.Medium, maxLines = 1)
    }
}

private const val DISABLED_ALPHA = 0.6f

/** O campo redondo "Buscar serviço", com a lupa; o catálogo é buscado 300 ms depois da última tecla. */
@Composable
private fun SearchField(
    query: String,
    onQuery: (String) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    val interaction = remember { MutableInteractionSource() }
    val focused by interaction.collectIsFocusedAsState()
    val pill = RoundedCornerShape(999.dp)
    Row(
        Modifier
            .fillMaxWidth()
            .background(scheme.surface, pill)
            .border(1.dp, if (focused) tokens.brand else scheme.outline, pill)
            .padding(horizontal = 14.dp, vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        SvgIcon(BraidIcons.search, size = 20.dp, color = tokens.brandAccent, modifier = Modifier.clearAndSetSemantics {})
        BasicTextField(
            value = query,
            onValueChange = onQuery,
            singleLine = true,
            interactionSource = interaction,
            textStyle = MaterialTheme.typography.bodyLarge.copy(fontSize = 16.sp, color = scheme.onBackground),
            cursorBrush = SolidColor(tokens.brand),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            modifier = Modifier.weight(1f).semantics { contentDescription = "Buscar serviço" },
            decorationBox = { inner ->
                Box(Modifier.heightIn(min = 40.dp).padding(vertical = 8.dp), contentAlignment = Alignment.CenterStart) {
                    if (query.isEmpty()) {
                        Text(
                            "Buscar serviço (Gmail, GitHub, Notion…)",
                            color = tokens.faint,
                            fontSize = 16.sp,
                            maxLines = 1,
                        )
                    }
                    inner()
                }
            },
        )
    }
}
