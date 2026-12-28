package app.braid.mobile.ui.connections

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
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
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.domain.connections.ChatSupportStatus
import app.braid.mobile.domain.connections.Connection
import app.braid.mobile.domain.connections.ConnectionStatus
import app.braid.mobile.domain.connections.GuideCapability
import app.braid.mobile.domain.connections.GuideContent
import app.braid.mobile.domain.connections.GuideExample
import app.braid.mobile.domain.connections.GuideState
import app.braid.mobile.domain.connections.GuideStatus
import app.braid.mobile.domain.connections.ServiceKeyTexts
import app.braid.mobile.domain.connections.ToolkitDetail
import app.braid.mobile.domain.connections.ToolkitTool
import app.braid.mobile.domain.connections.label
import app.braid.mobile.ui.documents.openOutside
import app.braid.mobile.ui.taskdetail.DetailTopBar
import app.braid.mobile.ui.taskdetail.FactRow
import app.braid.mobile.ui.taskdetail.Message
import app.braid.mobile.ui.taskdetail.Section

private const val GUIDE_PROGRESS_FRACTION = 0.58f
private val SkeletonRadius = RoundedCornerShape(2.dp)
private val GuideMarkRadius = RoundedCornerShape(3.dp)

private data class AccountSummaryState(
    val inline: String,
    val fact: String,
    val active: Boolean,
    val danger: Boolean,
)

private fun summarizeAccounts(accounts: List<Connection>): AccountSummaryState {
    if (accounts.isEmpty()) {
        return AccountSummaryState(
            inline = "Não conectada",
            fact = "Sem conta ligada",
            active = false,
            danger = false,
        )
    }
    val active = accounts.firstOrNull { it.status == ConnectionStatus.Active }
    if (active != null) {
        return AccountSummaryState(
            inline = "Ativa",
            fact = "Conectada · Tool Router",
            active = true,
            danger = false,
        )
    }
    val first = accounts.first()
    val fact =
        when (first.status) {
            ConnectionStatus.Expired -> "Expirada"
            ConnectionStatus.Failed -> "Falhou"
            ConnectionStatus.Inactive -> "Desativada"
            ConnectionStatus.Active -> "Conectada · Tool Router"
        }
    return AccountSummaryState(
        inline = first.status.label(),
        fact = fact,
        active = false,
        danger = true,
    )
}

private data class DocLinkEntry(
    val label: String,
    val href: String,
)

/**
 * Detalhe de um serviço do Composio: status imediato, ações de conectar/reconectar/desconectar,
 * a chave de API de um serviço sem login, fatos, links oficiais do MCP e do toolkit, guia inicial da 1ª visita (com polling não bloqueante)
 * e explorador de ferramentas disponíveis.
 */
@Composable
fun ConnectionDetailScreen(
    onBack: () -> Unit,
    viewModel: ConnectionDetailViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val context = LocalContext.current
    LaunchedEffect(viewModel) {
        viewModel.links.collect { url ->
            safeHttpUrl(url)?.let { openOutside(context, it) }
        }
    }
    LifecycleResumeEffect(viewModel) {
        viewModel.setVisible(true)
        viewModel.onResume()
        onPauseOrDispose {
            viewModel.setVisible(false)
            viewModel.onPause()
        }
    }
    ConnectionDetailContent(
        state = state,
        onBack = onBack,
        onKeyReady = viewModel::keyReady,
        onRetry = viewModel::retry,
        onRefresh = viewModel::refresh,
        onConnect = viewModel::connect,
        onDisconnect = viewModel::disconnect,
        keyActions = ServiceKeyActions(onType = viewModel::typeKey, onSave = viewModel::saveKey),
        onOpenUrl = { href -> safeHttpUrl(href)?.let { openOutside(context, it) } },
        onRefreshGuide = viewModel::refreshGuide,
        onCopyPrompt = { prompt, index ->
            val manager = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
            if (manager != null) {
                manager.setPrimaryClip(ClipData.newPlainText("Exemplo de pedido", prompt))
                viewModel.markPromptCopied(index)
            } else {
                viewModel.onPromptCopyFailed()
            }
        },
        onToolQuery = viewModel::setToolQuery,
        onToolFilter = viewModel::setToolFilter,
        onToggleToolParams = viewModel::toggleToolParams,
        onShowMoreTools = viewModel::showMoreTools,
    )
    state.asking?.let { asked ->
        ServiceKeyDialog(
            asked = asked,
            hasAccount =
                state.detail
                    ?.accounts
                    .orEmpty()
                    .isNotEmpty(),
            actions = ServiceKeyActions(onType = viewModel::typeAskedKey, onSave = viewModel::saveAskedKey),
            onDismiss = viewModel::dismissAskedKey,
        )
    }
}

@Composable
fun ConnectionDetailContent(
    state: ConnectionDetailUiState,
    onBack: () -> Unit,
    onKeyReady: () -> Unit,
    onRetry: () -> Unit,
    onRefresh: () -> Unit,
    onConnect: () -> Unit,
    onDisconnect: (Connection) -> Unit,
    keyActions: ServiceKeyActions,
    onOpenUrl: (String) -> Unit,
    onRefreshGuide: () -> Unit,
    onCopyPrompt: (String, Int) -> Unit,
    onToolQuery: (String) -> Unit,
    onToolFilter: (ToolFilter) -> Unit,
    onToggleToolParams: (String) -> Unit,
    onShowMoreTools: () -> Unit = {},
) {
    Column(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.statusBars)
            .imePadding()
            .semantics { contentDescription = "Detalhe da conexão" },
    ) {
        DetailTopBar(title = "CONEXÕES", onBack = onBack, backDescription = "Voltar para as conexões")
        BraidPullToRefresh(
            refreshing = state.refreshing,
            onRefresh = onRefresh,
            modifier = Modifier.fillMaxWidth().weight(1f),
            enabled = state.phase == ConnectionDetailPhase.Ready || state.phase == ConnectionDetailPhase.KeyMissing,
        ) {
            Column(
                Modifier
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState())
                    .padding(start = 20.dp, end = 20.dp, top = 6.dp, bottom = 28.dp)
                    .navigationBarsPadding(),
                verticalArrangement = Arrangement.spacedBy(20.dp),
            ) {
                when (state.phase) {
                    ConnectionDetailPhase.Loading -> Message("Carregando conexão…")
                    ConnectionDetailPhase.KeyMissing -> ComposioKeySetup(onKeyReady)
                    ConnectionDetailPhase.NotFound -> Message("Serviço não encontrado no seu projeto do Composio.")
                    ConnectionDetailPhase.Failed ->
                        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            Message("Não foi possível carregar os detalhes da conexão. Tente novamente.", alert = true)
                            EditorialActionButton(label = "Tentar de novo", enabled = true, onClick = onRetry)
                        }
                    ConnectionDetailPhase.Ready -> {
                        val detail = state.detail ?: return@Column
                        DetailBody(
                            state = state,
                            detail = detail,
                            onConnect = onConnect,
                            onDisconnect = onDisconnect,
                            keyActions = keyActions,
                            onOpenUrl = onOpenUrl,
                            onRefreshGuide = onRefreshGuide,
                            onCopyPrompt = onCopyPrompt,
                            onToolQuery = onToolQuery,
                            onToolFilter = onToolFilter,
                            onToggleToolParams = onToggleToolParams,
                            onShowMoreTools = onShowMoreTools,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun DetailBody(
    state: ConnectionDetailUiState,
    detail: ToolkitDetail,
    onConnect: () -> Unit,
    onDisconnect: (Connection) -> Unit,
    keyActions: ServiceKeyActions,
    onOpenUrl: (String) -> Unit,
    onRefreshGuide: () -> Unit,
    onCopyPrompt: (String, Int) -> Unit,
    onToolQuery: (String) -> Unit,
    onToolFilter: (ToolFilter) -> Unit,
    onToggleToolParams: (String) -> Unit,
    onShowMoreTools: () -> Unit,
) {
    state.notice?.let { EditorialNotice(it) }
    DetailHeader(
        detail = detail,
        busy = state.busy,
        confirmingId = state.confirmingId,
        onConnect = onConnect,
        onDisconnect = onDisconnect,
    )
    detail.keyForm?.let { form ->
        Section(ServiceKeyTexts.TITLE) {
            ServiceKeyFields(
                service = detail.toToolkit(),
                form = form,
                draft = state.keyDraft,
                hasAccount = detail.accounts.isNotEmpty(),
                actions = keyActions,
            )
        }
    }
    FactsSection(detail)
    if (detail.accounts.size > 1) {
        LinkedAccountsSection(
            detail = detail,
            busy = state.busy,
            confirmingId = state.confirmingId,
            onDisconnect = onDisconnect,
        )
    }
    OfficialDocsSection(detail = detail, onOpenUrl = onOpenUrl)
    GuideSection(
        detail = detail,
        guide = detail.guide,
        refreshingGuide = state.refreshingGuide,
        copiedPromptIndex = state.copiedPromptIndex,
        onRefreshGuide = onRefreshGuide,
        onCopyPrompt = onCopyPrompt,
    )
    ToolsExplorerSection(
        state = state,
        detail = detail,
        onToolQuery = onToolQuery,
        onToolFilter = onToolFilter,
        onToggleToolParams = onToggleToolParams,
        onShowMoreTools = onShowMoreTools,
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun DetailHeader(
    detail: ToolkitDetail,
    busy: String?,
    confirmingId: String?,
    onConnect: () -> Unit,
    onDisconnect: (Connection) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val statusInfo = summarizeAccounts(detail.accounts)
    val singleAccount = detail.accounts.singleOrNull()
    val hasExpiredAccount = detail.accounts.any { it.status != ConnectionStatus.Active }
    val eyebrow = if (detail.categories.isNotEmpty()) "COMPOSIO · ${detail.categories.first().uppercase()}" else "COMPOSIO"
    val idle = busy == null
    val connectBusy = busy == "connect:${detail.slug}"

    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Text(
            text = eyebrow,
            color = scheme.onSurfaceVariant,
            fontFamily = BraidMonoFont,
            fontSize = 12.sp,
            lineHeight = 16.sp,
            letterSpacing = 0.1.em,
        )
        Row(
            horizontalArrangement = Arrangement.spacedBy(14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            ToolkitLogo(detail.toToolkit(), size = LogoDetailSize)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(
                    text = detail.name,
                    modifier = Modifier.semantics { heading() },
                    color = scheme.onBackground,
                    style = MaterialTheme.typography.headlineLarge.copy(fontWeight = FontWeight.Normal, lineHeight = 36.sp),
                )
                StatusInline(label = statusInfo.inline, active = statusInfo.active, danger = statusInfo.danger)
            }
        }
        detail.description?.let { desc ->
            Text(
                text = desc,
                color = scheme.onSurfaceVariant,
                fontSize = 14.sp,
                lineHeight = 21.sp,
            )
        }
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (detail.accounts.isEmpty()) {
                EditorialActionButton(
                    label = if (connectBusy) "Abrindo…" else "Conectar no Composio",
                    enabled = idle,
                    tone = ActionTone.PrimarySolid,
                    onClick = onConnect,
                )
            } else {
                if (hasExpiredAccount) {
                    EditorialActionButton(
                        label = if (connectBusy) "Abrindo…" else "Reconectar",
                        enabled = idle,
                        tone = ActionTone.PrimarySolid,
                        onClick = onConnect,
                    )
                }
                EditorialActionButton(
                    label = if (connectBusy) "Abrindo…" else "Outra conta",
                    enabled = idle,
                    tone = ActionTone.BrandOutline,
                    onClick = onConnect,
                )
                if (singleAccount != null) {
                    val confirming = confirmingId == singleAccount.id
                    EditorialActionButton(
                        label =
                            when {
                                busy == singleAccount.id -> "Desconectando…"
                                confirming -> "Confirmar?"
                                else -> "Desconectar"
                            },
                        description = if (confirming) "Confirmar desconexão de ${detail.name}" else "Desconectar ${detail.name}",
                        enabled = idle,
                        tone = ActionTone.Danger,
                        confirming = confirming,
                        onClick = { onDisconnect(singleAccount) },
                    )
                }
            }
        }
    }
}

@Composable
private fun FactsSection(detail: ToolkitDetail) {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    val statusInfo = summarizeAccounts(detail.accounts)
    val accountSummary =
        if (detail.accounts.isEmpty()) {
            "—"
        } else {
            detail.accounts.joinToString(", ") { it.alias?.takeIf { alias -> alias.isNotBlank() } ?: it.id }
        }
    val schemesText = if (detail.authSchemes.isEmpty()) "—" else detail.authSchemes.joinToString(", ")
    Column {
        HorizontalDivider(color = hairlineColor())
        FactRow("Estado") {
            Text(
                text = statusInfo.fact,
                color =
                    when {
                        statusInfo.active -> tokens.brandAccent
                        statusInfo.danger -> scheme.error
                        else -> scheme.onBackground
                    },
                fontSize = 13.5.sp,
                lineHeight = 20.sp,
                fontWeight = FontWeight.Medium,
                textAlign = TextAlign.End,
            )
        }
        FactRow(if (detail.accounts.size > 1) "Contas" else "Conta") {
            Text(
                text = accountSummary,
                color = scheme.onBackground,
                fontFamily = BraidMonoFont,
                fontSize = 12.sp,
                lineHeight = 18.sp,
                textAlign = TextAlign.End,
            )
        }
        FactRow("No chat") {
            Text(
                text = detail.chatSupport.label,
                color = if (detail.chatSupport.status == ChatSupportStatus.Enabled) tokens.brandAccent else scheme.onBackground,
                fontSize = 13.5.sp,
                lineHeight = 20.sp,
                fontWeight = FontWeight.Medium,
                textAlign = TextAlign.End,
            )
        }
        FactRow("Autenticação") {
            Text(
                text = schemesText,
                color = scheme.onBackground,
                fontFamily = BraidMonoFont,
                fontSize = 12.sp,
                lineHeight = 18.sp,
                textAlign = TextAlign.End,
            )
        }
    }
}

@Composable
private fun LinkedAccountsSection(
    detail: ToolkitDetail,
    busy: String?,
    confirmingId: String?,
    onDisconnect: (Connection) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val idle = busy == null
    Section("Contas ligadas", count = detail.accounts.size.toString()) {
        Column {
            HorizontalDivider(color = hairlineColor())
            detail.accounts.forEach { account ->
                val accountName = account.alias?.takeIf { it.isNotBlank() } ?: account.id
                val confirming = confirmingId == account.id
                Row(
                    Modifier.fillMaxWidth().padding(vertical = 10.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(
                            text = accountName,
                            color = scheme.onBackground,
                            fontFamily = BraidMonoFont,
                            fontSize = 13.sp,
                            lineHeight = 18.sp,
                            fontWeight = FontWeight.Medium,
                        )
                        StatusInline(
                            label = account.status.label(),
                            active = account.status == ConnectionStatus.Active,
                            danger = account.status != ConnectionStatus.Active,
                        )
                    }
                    EditorialActionButton(
                        label =
                            when {
                                busy == account.id -> "Desconectando…"
                                confirming -> "Confirmar?"
                                else -> "Desconectar"
                            },
                        description = if (confirming) "Confirmar desconexão de $accountName" else "Desconectar $accountName",
                        enabled = idle,
                        tone = ActionTone.Danger,
                        confirming = confirming,
                        onClick = { onDisconnect(account) },
                    )
                }
                HorizontalDivider(color = hairlineColor())
            }
        }
    }
}

@Composable
private fun OfficialDocsSection(
    detail: ToolkitDetail,
    onOpenUrl: (String) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    val mcpDocUrl =
        detail.guide.content
            ?.officialMcpDocUrl
            ?.let(::safeHttpUrl)
            ?: safeHttpUrl(detail.docs.composioMcpUrl)
    val entries =
        buildList {
            mcpDocUrl?.let { add(DocLinkEntry("Documentação oficial do MCP", it)) }
            safeHttpUrl(detail.docs.composioToolkitUrl)?.let {
                add(DocLinkEntry("Documentação do serviço no Composio", it))
            }
            safeHttpUrl(detail.docs.serviceAppUrl)?.let {
                add(DocLinkEntry("Site oficial de ${detail.name}", it))
            }
        }
    if (entries.isEmpty()) return
    Section("Documentação oficial") {
        Column {
            HorizontalDivider(color = hairlineColor())
            entries.forEach { entry ->
                Row(
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 54.dp)
                        .clickable(role = Role.Button) { onOpenUrl(entry.href) }
                        .padding(vertical = 10.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(
                            text = entry.label,
                            color = scheme.onBackground,
                            fontSize = 14.5.sp,
                            lineHeight = 20.sp,
                            fontWeight = FontWeight.Medium,
                        )
                        Text(
                            text = entry.href,
                            color = tokens.faint,
                            fontFamily = BraidMonoFont,
                            fontSize = 11.5.sp,
                            lineHeight = 16.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    SvgIcon(
                        ConnectionIcons.externalLink,
                        size = 15.dp,
                        color = scheme.onSurfaceVariant,
                        modifier = Modifier.clearAndSetSemantics {},
                    )
                }
                HorizontalDivider(color = hairlineColor())
            }
        }
    }
}

@Composable
private fun GuideSection(
    detail: ToolkitDetail,
    guide: GuideState,
    refreshingGuide: Boolean,
    copiedPromptIndex: Int?,
    onRefreshGuide: () -> Unit,
    onCopyPrompt: (String, Int) -> Unit,
) {
    val content = guide.content
    val lockLabel = guide.refreshAvailableAt?.let(::guideRefreshLockLabel)
    when {
        // Com um guia na mão (pronto, ou o anterior enquanto o novo é gerado ou depois de a tentativa falhar), ele fica à vista.
        content != null ->
            GuideReadySections(
                content = content,
                status = guide.status,
                error = guide.error,
                lockLabel = lockLabel,
                toolCount = guide.toolCount ?: detail.tools.size,
                refreshingGuide = refreshingGuide,
                copiedPromptIndex = copiedPromptIndex,
                onRefreshGuide = onRefreshGuide,
                onCopyPrompt = onCopyPrompt,
            )
        guide.status == GuideStatus.Generating -> GuideGeneratingSection(detail.name, detail.tools.size)
        guide.status == GuideStatus.Failed -> GuideFailedSection(guide.error, lockLabel, refreshingGuide, onRefreshGuide)
        else -> Unit
    }
}

@Composable
private fun GuideGeneratingSection(
    toolkitName: String,
    toolsCount: Int,
) {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    val inspectText =
        if (toolsCount > 0) {
            "Inspecionando $toolsCount ferramentas e parâmetros reais"
        } else {
            "Inspecionando ferramentas e parâmetros reais"
        }
    Section("Guia inicial") {
        Column(
            Modifier.semantics { liveRegion = LiveRegionMode.Polite },
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            // Faixa de geração Editorial Caderno: acento esquerdo de 2dp e borda sutil sem raio.
            Row(
                Modifier
                    .fillMaxWidth()
                    .height(IntrinsicSize.Min)
                    .background(scheme.surface)
                    .border(1.dp, hairlineColor()),
            ) {
                Box(Modifier.width(2.dp).fillMaxHeight().background(tokens.brand))
                Column(
                    Modifier.weight(1f).padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Box(
                            Modifier
                                .size(24.dp)
                                .clip(GuideMarkRadius)
                                .background(tokens.brand),
                            contentAlignment = Alignment.Center,
                        ) {
                            SvgIcon(
                                ConnectionIcons.sparkles,
                                size = 14.dp,
                                color = scheme.background,
                                modifier = Modifier.clearAndSetSemantics {},
                            )
                        }
                        Text(
                            text = "CONSULTANDO DOCUMENTAÇÃO · 1ª VISITA",
                            color = scheme.onSurfaceVariant,
                            fontFamily = BraidMonoFont,
                            fontSize = 11.sp,
                            lineHeight = 16.sp,
                            letterSpacing = 0.08.em,
                        )
                    }
                    Box(Modifier.fillMaxWidth().height(2.dp).background(hairlineColor())) {
                        Box(Modifier.fillMaxWidth(GUIDE_PROGRESS_FRACTION).fillMaxHeight().background(tokens.brand))
                    }
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        GuideTraceStep(done = true, active = false, text = "Metadados de $toolkitName lidos no Composio")
                        GuideTraceStep(done = false, active = true, text = inspectText)
                        GuideTraceStep(
                            done = false,
                            active = false,
                            text = "Escrevendo guia inicial em português e salvando em cache",
                        )
                    }
                }
            }
            GuideSkeletonGroup()
            GuideSkeletonGroup()
        }
    }
}

@Composable
private fun GuideTraceStep(
    done: Boolean,
    active: Boolean,
    text: String,
) {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    val dotBg =
        when {
            active -> tokens.brand
            done -> tokens.brandSoft
            else -> Color.Transparent
        }
    val dotBorder = if (done || active) tokens.brand else scheme.outline
    Row(
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier
                .size(7.dp)
                .clip(EditorialMarkCorner)
                .background(dotBg)
                .border(1.dp, dotBorder, EditorialMarkCorner),
        )
        Text(
            text = text,
            color = if (active) scheme.onBackground else scheme.onSurfaceVariant,
            fontSize = 13.5.sp,
            lineHeight = 19.sp,
            fontWeight = if (active) FontWeight.Medium else FontWeight.Normal,
        )
    }
}

/** Esqueletos lisos sem shimmer, idênticos aos do web. */
@Composable
private fun GuideSkeletonGroup() {
    val fill = MaterialTheme.colorScheme.surfaceVariant
    Column(
        Modifier.fillMaxWidth().clearAndSetSemantics {},
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(
            Modifier
                .fillMaxWidth(0.42f)
                .height(16.dp)
                .clip(SkeletonRadius)
                .background(fill),
        )
        Box(
            Modifier
                .fillMaxWidth(0.92f)
                .height(12.dp)
                .clip(SkeletonRadius)
                .background(fill),
        )
        Box(
            Modifier
                .fillMaxWidth(0.68f)
                .height(12.dp)
                .clip(SkeletonRadius)
                .background(fill),
        )
    }
}

@Composable
private fun GuideFailedSection(
    error: String?,
    lockLabel: String?,
    refreshingGuide: Boolean,
    onRefreshGuide: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    Section("Guia inicial") {
        Row(
            Modifier
                .fillMaxWidth()
                .height(IntrinsicSize.Min)
                .background(scheme.surface)
                .border(1.dp, hairlineColor())
                .semantics { liveRegion = LiveRegionMode.Assertive },
        ) {
            Box(Modifier.width(2.dp).fillMaxHeight().background(scheme.error))
            Column(
                Modifier.weight(1f).padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text(
                    text = "NÃO FOI POSSÍVEL GERAR O GUIA INICIAL",
                    color = scheme.onSurfaceVariant,
                    fontFamily = BraidMonoFont,
                    fontSize = 11.sp,
                    lineHeight = 16.sp,
                    letterSpacing = 0.08.em,
                )
                Text(
                    text = error ?: "Não foi possível gerar o guia inicial deste serviço.",
                    color = scheme.onBackground,
                    fontSize = 13.5.sp,
                    lineHeight = 20.sp,
                )
                if (lockLabel != null) {
                    GuideLockText(lockLabel)
                } else {
                    EditorialActionButton(
                        label = if (refreshingGuide) "Gerando…" else "Tentar gerar novamente",
                        enabled = !refreshingGuide,
                        onClick = onRefreshGuide,
                    )
                }
            }
        }
    }
}

/** O link de atualizar o guia (ou tentar de novo, se a geração nova falhou), no rodapé do guia. */
@Composable
private fun GuideRefreshLink(
    status: GuideStatus,
    refreshingGuide: Boolean,
    onRefreshGuide: () -> Unit,
) {
    val label =
        when {
            refreshingGuide -> "ATUALIZANDO…"
            status == GuideStatus.Failed -> "TENTAR DE NOVO"
            else -> "ATUALIZAR GUIA"
        }
    Text(
        text = label,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        fontFamily = BraidMonoFont,
        fontSize = 11.sp,
        lineHeight = 16.sp,
        letterSpacing = 0.06.em,
        textDecoration = TextDecoration.Underline,
        modifier =
            Modifier
                .clip(EditorialTagCorner)
                .clickable(enabled = !refreshingGuide, role = Role.Button, onClick = onRefreshGuide)
                .padding(vertical = 2.dp),
    )
}

/** No lugar do botão de atualizar enquanto o limite da semana não libera. */
@Composable
private fun GuideLockText(label: String) {
    Text(
        text = label,
        color = braidTokens().faint,
        fontFamily = BraidMonoFont,
        fontSize = 11.sp,
        lineHeight = 16.sp,
        letterSpacing = 0.06.em,
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun GuideReadySections(
    content: GuideContent,
    status: GuideStatus,
    error: String?,
    lockLabel: String?,
    toolCount: Int,
    refreshingGuide: Boolean,
    copiedPromptIndex: Int?,
    onRefreshGuide: () -> Unit,
    onCopyPrompt: (String, Int) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    Section("Guia inicial") {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(
                text = content.overview,
                color = scheme.onBackground,
                fontSize = 15.sp,
                lineHeight = 24.sp,
            )
            if (status == GuideStatus.Failed) {
                EditorialNotice(
                    ConnectionsNotice("Não foi possível gerar um guia novo; este é o anterior. ${error.orEmpty()}".trim(), ok = false),
                )
            }
            FlowRow(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                if (status == GuideStatus.Generating) {
                    Text(
                        text = "Gerando um guia novo · este fica até ele ficar pronto",
                        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                        color = tokens.faint,
                        fontFamily = BraidMonoFont,
                        fontSize = 11.5.sp,
                        lineHeight = 16.sp,
                    )
                } else {
                    Text(
                        text = "Gerado pelo agente · $toolCount ferramentas reais lidas · salvo em cache",
                        color = tokens.faint,
                        fontFamily = BraidMonoFont,
                        fontSize = 11.5.sp,
                        lineHeight = 16.sp,
                    )
                }
                when {
                    status == GuideStatus.Generating -> Unit
                    lockLabel != null -> GuideLockText(lockLabel)
                    else -> GuideRefreshLink(status, refreshingGuide, onRefreshGuide)
                }
            }
        }
    }

    if (content.capabilities.isNotEmpty()) {
        Section("O que o agente consegue fazer") {
            Column {
                HorizontalDivider(color = hairlineColor())
                content.capabilities.forEach { capability ->
                    CapabilityBlock(capability)
                    HorizontalDivider(color = hairlineColor())
                }
            }
        }
    }

    if (content.examples.isNotEmpty()) {
        Section("Exemplos para pedir no chat") {
            Column {
                HorizontalDivider(color = hairlineColor())
                content.examples.forEachIndexed { index, example ->
                    ExamplePromptRow(
                        example = example,
                        copied = copiedPromptIndex == index,
                        onClick = { onCopyPrompt(example.prompt, index) },
                    )
                    HorizontalDivider(color = hairlineColor())
                }
            }
        }
    }

    if (content.caveats.isNotEmpty()) {
        Section("Cuidados e limites") {
            Column {
                HorizontalDivider(color = hairlineColor())
                content.caveats.forEach { caveat ->
                    Text(
                        text = caveat,
                        modifier = Modifier.fillMaxWidth().padding(vertical = 10.dp),
                        color = scheme.onSurfaceVariant,
                        fontSize = 13.5.sp,
                        lineHeight = 20.sp,
                    )
                    HorizontalDivider(color = hairlineColor())
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun CapabilityBlock(capability: GuideCapability) {
    val scheme = MaterialTheme.colorScheme
    Column(
        Modifier.fillMaxWidth().padding(vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        FlowRow(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Text(
                text = capability.group,
                color = scheme.onBackground,
                fontSize = 15.sp,
                lineHeight = 21.sp,
                fontWeight = FontWeight.SemiBold,
            )
            ToolAccessBadge(access = capability.access, hintText = capability.accessHint)
        }
        Column(Modifier.padding(start = 6.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
            capability.items.forEach { item ->
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("•", color = scheme.onSurfaceVariant, fontSize = 14.sp, lineHeight = 20.sp)
                    Text(item, color = scheme.onSurfaceVariant, fontSize = 14.sp, lineHeight = 20.sp)
                }
            }
        }
    }
}

@Composable
private fun ExamplePromptRow(
    example: GuideExample,
    copied: Boolean,
    onClick: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = onClick)
            .padding(vertical = 12.dp)
            .semantics { contentDescription = "Copiar exemplo: ${example.prompt}" },
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            example.command?.let { cmd ->
                Text(
                    text = cmd,
                    color = tokens.brandAccent,
                    fontFamily = BraidMonoFont,
                    fontSize = 11.sp,
                    lineHeight = 16.sp,
                )
            }
            Text(
                text = example.prompt,
                color = scheme.onBackground,
                fontSize = 14.5.sp,
                lineHeight = 21.sp,
            )
        }
        Box(
            Modifier
                .clip(EditorialTagCorner)
                .border(1.dp, scheme.outline, EditorialTagCorner)
                .padding(horizontal = 7.dp, vertical = 3.dp),
        ) {
            Text(
                text = if (copied) "COPIADO" else "COPIAR",
                color = scheme.onSurfaceVariant,
                fontFamily = BraidMonoFont,
                fontSize = 11.sp,
                lineHeight = 15.sp,
                letterSpacing = 0.06.em,
            )
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ToolsExplorerSection(
    state: ConnectionDetailUiState,
    detail: ToolkitDetail,
    onToolQuery: (String) -> Unit,
    onToolFilter: (ToolFilter) -> Unit,
    onToggleToolParams: (String) -> Unit,
    onShowMoreTools: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val filters =
        buildList {
            add(ToolFilter.All)
            add(ToolFilter.Read)
            add(ToolFilter.Write)
            add(ToolFilter.Send)
            if (state.hasChatTools) add(ToolFilter.Chat)
        }
    val filtered = state.filteredTools

    Section("Ferramentas disponíveis", count = detail.tools.size.toString()) {
        if (detail.tools.isEmpty()) {
            Text(
                text = "Nenhuma ferramenta disponível listada para este serviço.",
                modifier = Modifier.padding(vertical = 8.dp),
                color = scheme.onSurfaceVariant,
                fontSize = 13.5.sp,
                lineHeight = 20.sp,
            )
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                UnderlineSearchField(
                    query = state.toolQuery,
                    placeholder = "Filtrar por nome, slug ou descrição…",
                    contentDescriptionText = "Filtrar ferramentas disponíveis",
                    onQuery = onToolQuery,
                )
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    filters.forEach { filter ->
                        ToolFilterChip(
                            label = filter.label,
                            selected = state.toolFilter == filter,
                            onClick = { onToolFilter(filter) },
                        )
                    }
                }
                if (filtered.isEmpty()) {
                    Text(
                        text = "Nenhuma ferramenta corresponde ao filtro.",
                        modifier = Modifier.padding(vertical = 8.dp),
                        color = scheme.onSurfaceVariant,
                        fontSize = 13.5.sp,
                        lineHeight = 20.sp,
                    )
                } else {
                    Column {
                        HorizontalDivider(color = hairlineColor())
                        filtered.take(state.toolsShown).forEach { tool ->
                            ToolExplorerRow(
                                tool = tool,
                                expanded = tool.slug in state.expandedToolSlugs,
                                onToggleParams = { onToggleToolParams(tool.slug) },
                            )
                            HorizontalDivider(color = hairlineColor())
                        }
                    }
                    if (filtered.size > state.toolsShown) {
                        Spacer(Modifier.height(8.dp))
                        EditorialActionButton(
                            label = moreToolsLabel(state.toolsShown, filtered.size),
                            enabled = true,
                            onClick = onShowMoreTools,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun ToolFilterChip(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    Surface(
        onClick = onClick,
        shape = EditorialFilterCorner,
        color = if (selected) tokens.brandSoft else Color.Transparent,
        border = BorderStroke(1.dp, if (selected) tokens.brand else scheme.outline),
        modifier = Modifier.heightIn(min = 32.dp),
    ) {
        Box(Modifier.padding(horizontal = 10.dp, vertical = 6.dp), contentAlignment = Alignment.Center) {
            Text(
                text = label.uppercase(),
                color = if (selected) tokens.brandAccent else scheme.onSurfaceVariant,
                fontFamily = BraidMonoFont,
                fontSize = 11.sp,
                lineHeight = 14.sp,
                fontWeight = FontWeight.Medium,
                letterSpacing = 0.05.em,
            )
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ToolExplorerRow(
    tool: ToolkitTool,
    expanded: Boolean,
    onToggleParams: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    Column(
        Modifier.fillMaxWidth().padding(vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        FlowRow(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Column(Modifier.padding(end = 8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    text = tool.name,
                    color = scheme.onBackground,
                    fontSize = 14.5.sp,
                    lineHeight = 20.sp,
                    fontWeight = FontWeight.Medium,
                )
                Text(
                    text = tool.slug,
                    color = tokens.faint,
                    fontFamily = BraidMonoFont,
                    fontSize = 11.5.sp,
                    lineHeight = 16.sp,
                )
            }
            Row(
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (tool.enabledInChat) {
                    Box(
                        Modifier
                            .clip(EditorialTagCorner)
                            .border(1.dp, tokens.brand, EditorialTagCorner)
                            .padding(horizontal = 6.dp, vertical = 2.dp),
                    ) {
                        Text(
                            text = "ATIVA NO CHAT",
                            color = tokens.brandAccent,
                            fontFamily = BraidMonoFont,
                            fontSize = 10.5.sp,
                            lineHeight = 14.sp,
                            fontWeight = FontWeight.Medium,
                            letterSpacing = 0.05.em,
                        )
                    }
                }
                ToolAccessBadge(access = tool.access)
            }
        }
        if (tool.description.isNotBlank()) {
            Text(
                text = tool.description,
                color = scheme.onSurfaceVariant,
                fontSize = 13.5.sp,
                lineHeight = 20.sp,
            )
        }
        Row(
            Modifier
                .clip(EditorialTagCorner)
                .clickable(role = Role.Button, onClick = onToggleParams)
                .padding(vertical = 4.dp)
                .semantics {
                    contentDescription =
                        if (expanded) "Recolher parâmetros de ${tool.name}" else "Expandir parâmetros de ${tool.name}"
                },
            horizontalArrangement = Arrangement.spacedBy(5.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = if (tool.params.isNotEmpty()) "PARÂMETROS (${tool.params.size})" else "PARÂMETROS",
                color = scheme.onSurfaceVariant,
                fontFamily = BraidMonoFont,
                fontSize = 11.sp,
                lineHeight = 16.sp,
                letterSpacing = 0.05.em,
            )
            SvgIcon(
                BraidIcons.chevronDown,
                size = 14.dp,
                color = scheme.onSurfaceVariant,
                modifier = Modifier.rotate(if (expanded) 180f else 0f).clearAndSetSemantics {},
            )
        }
        if (expanded) {
            Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min).padding(top = 2.dp)) {
                Box(Modifier.width(1.dp).fillMaxHeight().background(hairlineColor()))
                Column(
                    Modifier.weight(1f).padding(start = 12.dp, top = 4.dp, bottom = 4.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    if (tool.params.isEmpty()) {
                        Text(
                            text = "Sem parâmetros.",
                            color = tokens.faint,
                            fontSize = 12.5.sp,
                            lineHeight = 18.sp,
                        )
                    } else {
                        tool.params.forEach { param ->
                            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                FlowRow(
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                    verticalArrangement = Arrangement.spacedBy(2.dp),
                                ) {
                                    Text(
                                        text = param.name,
                                        color = scheme.onBackground,
                                        fontFamily = BraidMonoFont,
                                        fontSize = 12.sp,
                                        lineHeight = 16.sp,
                                        fontWeight = FontWeight.Medium,
                                    )
                                    Text(
                                        text = param.type,
                                        color = scheme.onSurfaceVariant,
                                        fontFamily = BraidMonoFont,
                                        fontSize = 11.sp,
                                        lineHeight = 16.sp,
                                    )
                                    Text(
                                        text = if (param.required) "OBRIGATÓRIO" else "OPCIONAL",
                                        color = if (param.required) tokens.brandAccent else tokens.faint,
                                        fontFamily = BraidMonoFont,
                                        fontSize = 10.5.sp,
                                        lineHeight = 16.sp,
                                        letterSpacing = 0.04.em,
                                    )
                                }
                                param.description?.let { desc ->
                                    Text(
                                        text = desc,
                                        color = scheme.onSurfaceVariant,
                                        fontSize = 12.5.sp,
                                        lineHeight = 18.sp,
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
