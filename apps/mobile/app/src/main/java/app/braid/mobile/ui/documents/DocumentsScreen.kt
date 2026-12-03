package app.braid.mobile.ui.documents

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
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
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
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
import app.braid.mobile.core.designsystem.ProjectMark
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.TypeCapsule
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.core.designsystem.documentTokens
import app.braid.mobile.domain.artifact.Artifact
import app.braid.mobile.domain.artifact.ArtifactTypeGroup
import app.braid.mobile.domain.artifact.artifactRowFacts
import app.braid.mobile.domain.artifact.artifactRowLayout
import app.braid.mobile.domain.artifact.artifactTypeHue
import app.braid.mobile.domain.artifact.artifactTypeName
import app.braid.mobile.ui.agenda.ListSkeleton
import app.braid.mobile.ui.shell.ExecutionReserveSpacer
import app.braid.mobile.ui.shell.MainTab
import app.braid.mobile.ui.shell.PublishSectionMenu
import app.braid.mobile.ui.shell.SectionMenuModel
import app.braid.mobile.ui.shell.SectionSearch
import app.braid.mobile.ui.shell.sectionFacets
import app.braid.mobile.ui.tasks.AgentStatusIcon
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
            .windowInsetsPadding(WindowInsets.statusBars)
            .padding(horizontal = 20.dp),
    ) {
        Text(
            text = state.caption.uppercase(),
            modifier = Modifier.padding(top = 14.dp, bottom = 10.dp).semantics { liveRegion = LiveRegionMode.Polite },
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            fontFamily = BraidMonoFont,
            fontSize = 12.sp,
            lineHeight = 16.sp,
            letterSpacing = 0.08.em,
        )
        state.notice?.let { notice ->
            Text(
                text = notice,
                modifier = Modifier.padding(vertical = 6.dp).semantics { liveRegion = LiveRegionMode.Assertive },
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
                else -> {
                    val now = remember(shown) { Instant.now() }
                    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 120.dp + bottomInset)) {
                        state.groups.forEach { group ->
                            item(key = "group:${group.typeCode}") { GroupHead(group) }
                            itemsIndexed(group.artifacts, key = { _, artifact -> artifact.id }) { index, artifact ->
                                // O fio fica entre os artefatos da seção, na coluna do título: o primeiro de cada uma não tem.
                                if (index > 0) {
                                    HorizontalDivider(
                                        Modifier.padding(start = ROW_DIVIDER_INSET),
                                        color = MaterialTheme.colorScheme.outline,
                                    )
                                }
                                DocumentRow(artifact, now, onClick = { onOpenDocument(artifact.id) })
                            }
                        }
                        // A gaveta de execução, quando há, ocupa o pé da tela: o último artefato continua alcançável acima dela.
                        item { ExecutionReserveSpacer() }
                    }
                }
            }
        }
    }
}

/** O estado que não é lista (erro, vazio) rolando na vertical: o puxar para recarregar precisa de uma rolagem de onde vir. */
@Composable
private fun Scrolling(content: @Composable () -> Unit) {
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) { content() }
}

/** O hairline entre as linhas começa na coluna do título (cápsula de 20 dp e 12 dp de respiro), como no web. */
private val ROW_DIVIDER_INSET = 32.dp

/** O rótulo da seção, o de Tarefas: o tipo em mono, a contagem e o fio até a margem. Sem seta: a seção não fecha. */
@Composable
private fun GroupHead(group: ArtifactTypeGroup) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    Row(
        Modifier
            .fillMaxWidth()
            .padding(top = 18.dp, bottom = 4.dp)
            .semantics(mergeDescendants = true) { heading() },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(
            text = group.title.uppercase(),
            color = muted,
            fontFamily = BraidMonoFont,
            fontWeight = FontWeight.Medium,
            fontSize = 12.sp,
            lineHeight = 16.sp,
            letterSpacing = 0.08.em,
        )
        Text(
            text = group.artifacts.size.toString(),
            color = documentTokens().faint,
            fontFamily = BraidMonoFont,
            fontSize = 12.sp,
            lineHeight = 16.sp,
        )
        HorizontalDivider(Modifier.weight(1f), color = MaterialTheme.colorScheme.outline)
    }
}

/**
 * A linha uniforme (`ArtifactRow` do web): a cápsula do tipo presa à primeira linha; o título e, na ponta direita, o
 * número do tipo ou o quando, o ícone do status do agente e a marca do projeto; e a segunda linha, na coluna do título,
 * com o resto do apoio e as tags.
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
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = onClick)
            .semantics(mergeDescendants = true) {}
            .padding(vertical = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.Top,
    ) {
        TypeCapsule(
            hue = artifactTypeHue(artifact.typeCode),
            label = artifactTypeName(artifact.typeCode),
            glyph = DocumentIcons.glyph(artifact.type),
        )
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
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
                    layout.rightMeta?.let { meta ->
                        Text(
                            text = meta,
                            color = if (layout.figure) MaterialTheme.colorScheme.onBackground else muted,
                            fontFamily = BraidMonoFont,
                            fontWeight = if (layout.figure) FontWeight.Medium else null,
                            fontSize = 11.5.sp,
                            lineHeight = 16.sp,
                            maxLines = 1,
                        )
                    }
                    layout.agentStatus?.let { status -> AgentStatusIcon(status, size = 16.dp) }
                    artifact.project?.let { project -> ProjectMark(project, labelled = true) }
                }
            }
            if (layout.secondLine.isNotEmpty() || layout.tags.isNotEmpty()) {
                Row(
                    Modifier.fillMaxWidth().clipToBounds(),
                    horizontalArrangement = Arrangement.spacedBy(7.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    if (layout.secondLine.isNotEmpty()) {
                        Text(
                            text = layout.secondLine,
                            modifier = Modifier.weight(1f, fill = false),
                            color = faint,
                            fontSize = 12.sp,
                            lineHeight = 16.sp,
                            maxLines = 1,
                            softWrap = false,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    if (layout.secondLine.isNotEmpty() && layout.tags.isNotEmpty()) {
                        Text("·", modifier = Modifier.clearAndSetSemantics {}, color = faint, fontSize = 12.sp, lineHeight = 16.sp)
                    }
                    if (layout.tags.isNotEmpty()) {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                            layout.tags.forEach { tag ->
                                Text("#$tag", color = faint, fontSize = 12.sp, lineHeight = 16.sp, maxLines = 1, softWrap = false)
                            }
                            if (layout.hiddenTags > 0) {
                                Text(
                                    "+${layout.hiddenTags}",
                                    color = faint,
                                    fontFamily = BraidMonoFont,
                                    fontSize = 11.sp,
                                    lineHeight = 16.sp,
                                    maxLines = 1,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun LoadingList() {
    Column {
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
