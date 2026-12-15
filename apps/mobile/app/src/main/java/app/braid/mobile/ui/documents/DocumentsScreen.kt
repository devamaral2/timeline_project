package app.braid.mobile.ui.documents

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.BraidPill
import app.braid.mobile.core.designsystem.BraidPullToRefresh
import app.braid.mobile.core.designsystem.ProjectLine
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.TypeCapsule
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.core.designsystem.kindColor
import app.braid.mobile.domain.artifact.Artifact
import app.braid.mobile.domain.artifact.ArtifactType
import app.braid.mobile.domain.artifact.ArtifactTypeGroup
import app.braid.mobile.domain.artifact.artifactRowFacts
import app.braid.mobile.domain.artifact.artifactRowLayout
import app.braid.mobile.domain.artifact.artifactTypeHue
import app.braid.mobile.domain.artifact.artifactTypeName
import app.braid.mobile.domain.artifact.openTypeIndex
import app.braid.mobile.ui.agenda.ListSkeleton
import app.braid.mobile.ui.shell.ExecutionReserveSpacer
import app.braid.mobile.ui.shell.MainTab
import app.braid.mobile.ui.shell.PublishSectionMenu
import app.braid.mobile.ui.shell.SectionMenuModel
import app.braid.mobile.ui.shell.SectionSearch
import app.braid.mobile.ui.shell.sectionFacets
import app.braid.mobile.ui.tasks.AgentStatusIcon
import app.braid.mobile.ui.tasks.StatusPager
import app.braid.mobile.ui.tasks.StatusTab
import java.time.Instant

/**
 * A aba Artefatos: os artefatos do usuário em uma seção por tipo, cada uma do mais recente para o mais antigo, e o menu
 * da seção com a busca.
 */
@Composable
fun DocumentsScreen(
    onOpenDocument: (String) -> Unit,
    viewModel: DocumentsViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    // O primeiro ON_RESUME é o de abrir a tela, e o ViewModel já leu a lista ao nascer.
    var firstResume by remember { mutableStateOf(true) }
    LifecycleResumeEffect(Unit) {
        if (firstResume) firstResume = false else viewModel.onResume()
        onPauseOrDispose {}
    }
    DocumentsContent(
        state,
        onOpenDocument,
        onRetry = viewModel::retry,
        onClear = viewModel::clearFilters,
        onRefresh = viewModel::pull,
    )
    // O menu da seção: as fichas e a busca (que só aparece quando há artefato); a escolha de executor é do shell.
    PublishSectionMenu(
        tab = MainTab.Documents,
        model =
            SectionMenuModel(
                count = state.shown?.size,
                total = if (state.facetsOn) state.owned?.size else null,
                facets = sectionFacets(state.facetRows, viewModel::toggleFacet),
                search = if (state.hasArtifacts) SectionSearch("Buscar nos artefatos", state.query, viewModel::search) else null,
                filtered = state.filtered,
                onClear = viewModel::clearFilters,
            ),
    )
}

@Composable
fun DocumentsContent(
    state: DocumentsUiState,
    onOpenDocument: (String) -> Unit,
    onRetry: () -> Unit,
    onClear: () -> Unit,
    onRefresh: () -> Unit,
) {
    val bottomInset = with(LocalDensity.current) { WindowInsets.navigationBars.getBottom(this).toDp() }
    Column(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.statusBars),
    ) {
        Text(
            text = state.caption.uppercase(),
            modifier =
                Modifier.padding(start = 20.dp, end = 20.dp, top = 14.dp, bottom = 10.dp).semantics {
                    liveRegion =
                        LiveRegionMode.Polite
                },
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            fontFamily = BraidMonoFont,
            fontSize = 12.sp,
            lineHeight = 16.sp,
            letterSpacing = 0.08.em,
        )
        state.notice?.let { notice ->
            Text(
                text = notice,
                modifier = Modifier.padding(horizontal = 20.dp, vertical = 6.dp).semantics { liveRegion = LiveRegionMode.Assertive },
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                fontSize = 13.sp,
                lineHeight = 18.sp,
            )
        }
        val shown = state.shown
        // Puxar para recarregar: fora da primeira leitura (o esqueleto). O erro e o vazio rolam, para o gesto ter de onde vir.
        BraidPullToRefresh(
            refreshing = state.refreshing,
            onRefresh = onRefresh,
            modifier = Modifier.fillMaxWidth().weight(1f),
            enabled = shown != null || state.failed,
        ) {
            when {
                state.failed -> Scrolling { LoadFailed(onRetry) }
                shown == null -> LoadingList()
                shown.isEmpty() -> Scrolling { EmptyList(state.empty ?: EmptyKind.NoneYet, onClear) }
                else -> TypePager(state.groups, onOpenDocument, bottomInset, Modifier.fillMaxSize())
            }
        }
    }
}

/**
 * Os artefatos numa faixa de glifos (o `StatusPager` das tarefas): uma coluna por tipo presente, na ordem dos tipos, com o desenho do
 * tipo e a contagem (o nome só vai ao leitor de tela) na cor do tipo quando aberta, e um painel por tipo, do mais recente para o mais
 * antigo, sem cabeçalho de seção. Tocar numa coluna ou arrastar a faixa, a borda ou a lista troca de tipo. Não há coluna "Todos". O
 * tipo aberto é guardado aqui: se uma ficha o esvazia, abre o primeiro tipo; o seletor é refeito quando o conjunto de tipos muda.
 */
@Composable
private fun TypePager(
    groups: List<ArtifactTypeGroup>,
    onOpenDocument: (String) -> Unit,
    bottomInset: Dp,
    modifier: Modifier = Modifier,
) {
    var chosen by rememberSaveable { mutableStateOf<String?>(null) }
    val now = remember(groups) { Instant.now() }
    val fallback = MaterialTheme.colorScheme.onBackground
    val tabs =
        groups.map { group ->
            val hue = artifactTypeHue(group.typeCode)
            val type = ArtifactType.fromCode(group.typeCode)
            StatusTab(
                group.typeCode,
                group.title,
                DocumentIcons.glyph(type),
                TYPE_TAB_STROKE,
                group.artifacts.size,
                hue?.let { kindColor(it) } ?: fallback,
            )
        }
    key(groups.map { it.typeCode }) {
        StatusPager(
            tabs = tabs,
            modifier = modifier,
            bottomPadding = 120.dp + bottomInset,
            initialPage = openTypeIndex(groups, chosen),
            onPageChange = { index -> chosen = groups.getOrNull(index)?.typeCode },
            pageAnywhere = true,
        ) { index ->
            groups[index].artifacts.forEachIndexed { rowIndex, artifact ->
                // O fio fica entre os artefatos do painel, desde a margem: o primeiro não tem (o da faixa faz esse papel).
                if (rowIndex > 0) HorizontalDivider(color = MaterialTheme.colorScheme.outline)
                DocumentRow(artifact, now, onClick = { onOpenDocument(artifact.id) })
            }
            // A gaveta de execução, quando há, ocupa o pé da tela: o último artefato continua alcançável acima dela.
            ExecutionReserveSpacer()
        }
    }
}

/** O traço do desenho do tipo na faixa: o de 2 do lucide, como no web (a cápsula usa 1,85 no quadrado de 13). */
private const val TYPE_TAB_STROKE = 2f

/** O estado que não é lista (erro, vazio) rolando na vertical: o puxar para recarregar precisa de uma rolagem de onde vir. */
@Composable
private fun Scrolling(content: @Composable () -> Unit) {
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp)) { content() }
}

/**
 * A linha uniforme (`ArtifactRow` do web), em três linhas e sem nada na frente: o título e, na ponta direita, o ícone do
 * status do agente, o nome do tipo e a cápsula dele; o projeto (marca e nome), o quando e as tags em mono; e o começo da
 * descrição em uma linha, com o número do tipo abrindo-a. A linha toda é o alvo do toque.
 */
@Composable
private fun DocumentRow(
    artifact: Artifact,
    now: Instant,
    onClick: () -> Unit,
) {
    val layout = remember(artifact, now) { artifactRowLayout(artifactRowFacts(artifact, now)) }
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val faint = braidTokens().faint
    Column(
        Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = onClick)
            .semantics(mergeDescendants = true) {}
            .padding(vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        Row(
            Modifier.fillMaxWidth().defaultMinSize(minHeight = 20.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = artifact.name,
                modifier = Modifier.weight(1f),
                color = MaterialTheme.colorScheme.onBackground,
                fontSize = 15.sp,
                fontWeight = FontWeight.Medium,
                lineHeight = 20.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                layout.agentStatus?.let { status -> AgentStatusIcon(status, size = 16.dp) }
                Text(
                    text = artifactTypeName(artifact.typeCode),
                    color = muted,
                    fontFamily = BraidMonoFont,
                    fontSize = 11.5.sp,
                    lineHeight = 16.sp,
                    maxLines = 1,
                )
                // O nome do tipo já está escrito ao lado: a cápsula só desenha.
                TypeCapsule(
                    hue = artifactTypeHue(artifact.typeCode),
                    label = artifactTypeName(artifact.typeCode),
                    glyph = DocumentIcons.glyph(artifact.type),
                    modifier = Modifier.clearAndSetSemantics {},
                )
            }
        }
        Row(
            Modifier.fillMaxWidth().clipToBounds(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            // O projeto encolhe (o nome corta) antes de o quando e as tags perderem lugar.
            artifact.project?.let { project -> ProjectLine(project, Modifier.weight(1f, fill = false), markFirst = true) }
            Text(
                layout.updated,
                color = faint,
                fontFamily = BraidMonoFont,
                fontSize = 11.5.sp,
                lineHeight = 16.sp,
                maxLines = 1,
                softWrap = false,
            )
            layout.tags.forEach { tag ->
                Text(
                    "#$tag",
                    color = faint,
                    fontFamily = BraidMonoFont,
                    fontSize = 11.5.sp,
                    lineHeight = 16.sp,
                    maxLines = 1,
                    softWrap = false,
                )
            }
            if (layout.hiddenTags > 0) {
                Text(
                    "+${layout.hiddenTags}",
                    color = faint,
                    fontFamily = BraidMonoFont,
                    fontSize = 11.5.sp,
                    lineHeight = 16.sp,
                    maxLines = 1,
                )
            }
        }
        if (layout.figure != null || layout.description.isNotEmpty()) {
            Row(
                Modifier.fillMaxWidth().clipToBounds(),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                layout.figure?.let { figure ->
                    Text(
                        figure,
                        color = MaterialTheme.colorScheme.onBackground,
                        fontFamily = BraidMonoFont,
                        fontWeight = FontWeight.Medium,
                        fontSize = 12.sp,
                        lineHeight = 18.sp,
                        maxLines = 1,
                        softWrap = false,
                    )
                }
                if (layout.figure != null && layout.description.isNotEmpty()) {
                    Text("·", modifier = Modifier.clearAndSetSemantics {}, color = muted, fontSize = 13.sp, lineHeight = 18.sp)
                }
                if (layout.description.isNotEmpty()) {
                    Text(
                        text = layout.description,
                        modifier = Modifier.weight(1f, fill = false),
                        color = if (layout.alert) MaterialTheme.colorScheme.error else muted,
                        fontSize = 13.sp,
                        lineHeight = 18.sp,
                        maxLines = 1,
                        softWrap = false,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
    }
}

@Composable
private fun LoadingList() {
    Column(Modifier.padding(horizontal = 20.dp)) {
        ListSkeleton()
        Text(
            text = "Carregando artefatos…",
            modifier = Modifier.padding(top = 8.dp).semantics { liveRegion = LiveRegionMode.Polite },
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            fontFamily = BraidMonoFont,
            fontSize = 12.sp,
            lineHeight = 16.sp,
            letterSpacing = 0.08.em,
        )
    }
}

@Composable
private fun LoadFailed(onRetry: () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(vertical = 28.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Text(
            text = "Não foi possível carregar os artefatos.",
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Assertive },
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            fontSize = 14.sp,
            lineHeight = 20.sp,
        )
        BraidPill(text = "Tentar de novo", onClick = onRetry)
    }
}

/** O quadro tracejado do estado vazio, como o `.empty` do web. */
@Composable
private fun EmptyList(
    kind: EmptyKind,
    onClear: () -> Unit,
) {
    val dash = MaterialTheme.colorScheme.outlineVariant
    val (title, text) =
        when (kind) {
            EmptyKind.NoneYet -> "Nenhum artefato ainda" to "Os artefatos aparecem aqui assim que existirem."
            EmptyKind.NothingFound -> "Nenhum artefato encontrado" to "Nada combina com os filtros escolhidos."
        }
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .drawBehind {
                    drawRoundRect(
                        color = dash,
                        cornerRadius = CornerRadius(14.dp.toPx()),
                        style = Stroke(width = 1.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 3.dp.toPx()))),
                    )
                }.padding(horizontal = 24.dp, vertical = 48.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        SvgIcon(BraidIcons.fileText, size = 32.dp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(
            title,
            color = MaterialTheme.colorScheme.onBackground,
            style = MaterialTheme.typography.headlineSmall,
            textAlign = TextAlign.Center,
        )
        Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 14.sp, lineHeight = 21.sp, textAlign = TextAlign.Center)
        if (kind == EmptyKind.NothingFound) BraidPill(text = "Limpar filtros", onClick = onClear)
    }
}
