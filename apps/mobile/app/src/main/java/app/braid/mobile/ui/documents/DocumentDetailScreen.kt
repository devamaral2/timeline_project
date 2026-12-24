package app.braid.mobile.ui.documents

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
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
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.core.designsystem.documentTokens
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.domain.artifact.Artifact
import app.braid.mobile.domain.artifact.ArtifactTaskLink
import app.braid.mobile.domain.artifact.artifactTypeName
import app.braid.mobile.domain.artifact.whenLabel
import app.braid.mobile.domain.request.EditEntityType
import app.braid.mobile.domain.request.PENDING_MEAL_EDIT_TEXT
import app.braid.mobile.ui.aiedit.EntityEditBar
import app.braid.mobile.ui.project.ProjectDetailLink
import app.braid.mobile.ui.taskdetail.DetailIcons
import app.braid.mobile.ui.taskdetail.ModelValue
import app.braid.mobile.ui.taskdetail.ProviderValue
import app.braid.mobile.ui.taskdetail.TagText
import app.braid.mobile.ui.tasks.TaskKindMark
import java.time.Instant

/** O detalhe de um artefato: lê `GET /api/artifacts/{id}` e, num alimento em cálculo, o relê enquanto a tela está à vista. */
@Composable
fun DocumentDetailPage(
    onBack: () -> Unit,
    onOpenTask: (String) -> Unit,
    onEdit: (String) -> Unit,
    onDeleted: () -> Unit,
    onOpenProject: (String) -> Unit,
    /** O atalho do `/model` sem provedor, na barra de edição: a tela "Modelos e agentes". */
    onOpenModels: () -> Unit = {},
    viewModel: DocumentDetailViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val deleted = (state as? DocumentDetailUiState.Ready)?.deleted == true
    LaunchedEffect(deleted) { if (deleted) onDeleted() }
    LifecycleResumeEffect(Unit) {
        viewModel.setVisible(true)
        onPauseOrDispose { viewModel.setVisible(false) }
    }
    DocumentDetailContent(
        state,
        onBack = onBack,
        onOpenTask = onOpenTask,
        onOpenProject = onOpenProject,
        onRetry = viewModel::retry,
        onRefresh = viewModel::pull,
        onEdit = onEdit,
        onAskDelete = viewModel::askDelete,
        onDismissDelete = viewModel::dismissDelete,
        onConfirmDelete = viewModel::confirmDelete,
        footer =
            (state as? DocumentDetailUiState.Ready)?.editType?.let { type ->
                { EditFooter(state as DocumentDetailUiState.Ready, type, onEdited = viewModel::refresh, onOpenModels = onOpenModels) }
            },
    )
}

/** A barra de edição por IA do artefato aberto; refeição em cálculo a desliga. */
@Composable
private fun EditFooter(
    ready: DocumentDetailUiState.Ready,
    type: EditEntityType,
    onEdited: () -> Unit,
    onOpenModels: () -> Unit,
) {
    val artifact = ready.artifact
    EntityEditBar(
        entityType = type,
        entityId = artifact.id,
        onEdited = onEdited,
        disabledReason = if (ready.pendingMeal) PENDING_MEAL_EDIT_TEXT else null,
        onOpenModels = onOpenModels,
    )
}

@Composable
fun DocumentDetailContent(
    state: DocumentDetailUiState,
    onBack: () -> Unit,
    onOpenTask: (String) -> Unit,
    onOpenProject: (String) -> Unit,
    onRetry: () -> Unit,
    onRefresh: () -> Unit,
    onEdit: (String) -> Unit,
    onAskDelete: () -> Unit,
    onDismissDelete: () -> Unit,
    onConfirmDelete: () -> Unit,
    /** A barra de edição por IA, fixa no pé da tela. */
    footer: (@Composable () -> Unit)? = null,
) {
    val ready = state as? DocumentDetailUiState.Ready
    val actions = ready?.takeIf { it.canEdit }
    val bottomInset = with(LocalDensity.current) { WindowInsets.navigationBars.getBottom(this).toDp() }
    Column(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.statusBars),
    ) {
        TopBar(onBack, actions = actions?.let { DetailActions(onEdit = { onEdit(it.artifact.id) }, onDelete = onAskDelete) })
        // Puxar para recarregar: só com o artefato lido; o erro tem o "Tentar de novo" e o esqueleto é a primeira leitura.
        BraidPullToRefresh(
            refreshing = ready?.refreshing == true,
            onRefresh = onRefresh,
            modifier = Modifier.fillMaxWidth().weight(1f),
            enabled = ready != null,
        ) {
            Column(
                Modifier
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState())
                    .padding(start = 20.dp, end = 20.dp, bottom = 32.dp + if (footer == null) bottomInset else 0.dp),
                verticalArrangement = Arrangement.spacedBy(28.dp),
            ) {
                when (state) {
                    DocumentDetailUiState.Loading -> Message("Carregando artefato…", alert = false)
                    DocumentDetailUiState.Missing -> Message("Artefato não encontrado.", alert = true)
                    DocumentDetailUiState.Error -> {
                        Message("Não foi possível carregar o artefato. Tente novamente.", alert = true)
                        BraidPill(text = "Tentar de novo", onClick = onRetry)
                    }
                    is DocumentDetailUiState.Ready -> ReadyContent(state, onOpenTask, onOpenProject)
                }
            }
        }
        footer?.invoke()
    }
    if (ready != null && ready.delete.open) DeleteDialog(ready.artifact.name, ready.delete, onDismissDelete, onConfirmDelete)
}

/** "Editar" e "Excluir" do menu "Mais ações": só a nota de texto própria os tem. */
private class DetailActions(
    val onEdit: () -> Unit,
    val onDelete: () -> Unit,
)

@Composable
private fun TopBar(
    onBack: () -> Unit,
    actions: DetailActions?,
) {
    var menuOpen by remember { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(
            Modifier
                .size(44.dp)
                .clickable(role = Role.Button, onClick = onBack)
                .semantics { contentDescription = "Voltar para Artefatos" },
            contentAlignment = Alignment.Center,
        ) {
            SvgIcon(
                BraidIcons.chevronLeft,
                size = 22.dp,
                color = MaterialTheme.colorScheme.onBackground,
                modifier = Modifier.clearAndSetSemantics {},
            )
        }
        Text(
            text = "Artefato",
            modifier = Modifier.padding(start = 4.dp).weight(1f),
            color = MaterialTheme.colorScheme.onBackground,
            fontSize = 15.sp,
            lineHeight = 20.sp,
            fontWeight = FontWeight.SemiBold,
        )
        if (actions != null) {
            Box {
                Box(
                    Modifier
                        .size(48.dp)
                        .clip(CircleShape)
                        .clickable(role = Role.Button) { menuOpen = true }
                        .semantics { contentDescription = "Mais ações" },
                    contentAlignment = Alignment.Center,
                ) {
                    SvgIcon(
                        DetailIcons.ellipsisVertical,
                        size = 20.dp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.clearAndSetSemantics {},
                    )
                }
                DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                    DropdownMenuItem(
                        text = { Text("Editar", fontSize = 14.sp) },
                        onClick = {
                            menuOpen = false
                            actions.onEdit()
                        },
                    )
                    DropdownMenuItem(
                        text = { Text("Excluir", color = MaterialTheme.colorScheme.error, fontSize = 14.sp) },
                        leadingIcon = { SvgIcon(DetailIcons.trash, size = 18.dp, color = MaterialTheme.colorScheme.error) },
                        onClick = {
                            menuOpen = false
                            actions.onDelete()
                        },
                    )
                }
            }
        }
    }
}

@Composable
private fun DeleteDialog(
    name: String,
    dialog: DocumentDeleteDialog,
    onDismiss: () -> Unit,
    onConfirm: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = MaterialTheme.colorScheme.background,
        icon = { SvgIcon(DetailIcons.alertTriangle, size = 24.dp, color = MaterialTheme.colorScheme.error) },
        title = { Text("Excluir nota", style = MaterialTheme.typography.titleLarge) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(
                    text = "“$name” será excluída e não poderá ser recuperada.",
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    fontSize = 14.sp,
                    lineHeight = 24.sp,
                )
                dialog.error?.let {
                    Text(
                        it,
                        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Assertive },
                        color = MaterialTheme.colorScheme.error,
                        fontSize = 12.sp,
                        lineHeight = 16.sp,
                    )
                }
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss, enabled = !dialog.running) { Text("Cancelar", color = MaterialTheme.colorScheme.onBackground) }
        },
        confirmButton = {
            TextButton(onClick = onConfirm, enabled = !dialog.running) {
                Text(if (dialog.running) "Excluindo..." else "Excluir", color = MaterialTheme.colorScheme.error)
            }
        },
    )
}

@Composable
private fun Message(
    text: String,
    alert: Boolean,
) {
    Text(
        text = text,
        modifier = Modifier.padding(top = 28.dp).semantics { liveRegion = if (alert) LiveRegionMode.Assertive else LiveRegionMode.Polite },
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        fontSize = 14.sp,
        lineHeight = 20.sp,
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ReadyContent(
    state: DocumentDetailUiState.Ready,
    onOpenTask: (String) -> Unit,
    onOpenProject: (String) -> Unit,
) {
    val artifact = state.artifact
    // O aviso do puxar que falhou fica no topo, onde a pessoa puxou, no estilo da linha de erro da exclusão.
    state.pullNotice?.let {
        Text(
            text = it,
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Assertive },
            color = MaterialTheme.colorScheme.error,
            fontSize = 12.sp,
            lineHeight = 16.sp,
        )
    }
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        // O tipo: a cápsula de 20dp e o rótulo em português, em Sans, na primeira linha.
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            ArtifactTypeCapsule(artifact)
            Text(
                text = artifactTypeName(artifact),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                fontSize = 12.sp,
                lineHeight = 16.sp,
            )
        }
        Text(
            text = artifact.name,
            color = MaterialTheme.colorScheme.onBackground,
            fontSize = 24.sp,
            lineHeight = 30.sp,
            fontWeight = FontWeight.SemiBold,
            letterSpacing = (-0.02).em,
        )
    }
    if (artifact.project != null || artifact.tags.isNotEmpty() || artifact.global || artifact.model != null) {
        Column {
            // O projeto troca pela edição; aqui a linha abre os detalhes dele.
            artifact.project?.let { project -> FactBlock("Projeto") { ProjectDetailLink(project, onOpenProject) } }
            artifact.model?.let { writer ->
                FactBlock("Provedor") { ProviderValue(writer.provider) }
                FactBlock("Modelo") { ModelValue(writer.provider, writer.model) }
            }
            if (artifact.tags.isNotEmpty()) {
                FactBlock("Tags") {
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.End),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        artifact.tags.forEach { tag -> TagText(tag) }
                    }
                }
            }
            if (artifact.global) FactRow("Origem", "Catálogo global")
        }
    }
    ArtifactContent(artifact)
    if (state.showsTasks) TasksSection(artifact, state.now, onOpenTask)
    RecordSection(artifact, state.now)
}

@Composable
private fun FactBlock(
    label: String,
    value: @Composable () -> Unit,
) {
    Row(
        Modifier.fillMaxWidth().padding(vertical = 8.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.Top,
    ) {
        Text(label, Modifier.padding(end = 16.dp), color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 14.sp, lineHeight = 20.sp)
        value()
    }
}

@Composable
internal fun SectionLabel(
    title: String,
    count: Int? = null,
) {
    Row(
        Modifier.padding(bottom = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            title.uppercase(),
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            fontFamily = BraidMonoFont,
            fontSize = 12.sp,
            lineHeight = 16.sp,
            letterSpacing = 0.1.em,
            fontWeight = FontWeight.Medium,
        )
        count?.let { Text("$it", color = documentTokens().faint, fontFamily = BraidMonoFont, fontSize = 12.sp, lineHeight = 16.sp) }
    }
}

/** Uma linha por tarefa: o ícone do tipo, o nome, a relação (o código do contrato) e quando a tarefa começa; leva ao detalhe dela. */
@Composable
private fun TasksSection(
    artifact: Artifact,
    now: Instant,
    onOpenTask: (String) -> Unit,
) {
    Column {
        SectionLabel("Tarefas", artifact.tasks.size.takeIf { it > 1 })
        artifact.tasks.forEach { link ->
            HorizontalDivider(color = hairlineColor())
            TaskLinkRow(link, now, onClick = { onOpenTask(link.taskId) })
        }
        HorizontalDivider(color = hairlineColor())
    }
}

@Composable
private fun TaskLinkRow(
    link: ArtifactTaskLink,
    now: Instant,
    onClick: () -> Unit,
) {
    val sub = link.relation + (link.startedAt?.let { " · ${whenLabel(it, now)}" } ?: "")
    // O ícone do tipo da tarefa: o de agente no contorno verde da marca, sem borda e sem fundo; o de pessoa na cor do tipo.
    LinkRow(link.name, sub, onClick) { TaskKindMark(link.kind, brand = true, showCode = false) }
}

/** Uma linha que leva a outro detalhe: o ícone do tipo, o nome, a linha de baixo em mono e a seta. */
@Composable
internal fun IconLinkRow(
    icon: List<SvgPart>,
    title: String,
    sub: String,
    onClick: () -> Unit,
    tint: Color = MaterialTheme.colorScheme.onSurfaceVariant,
) {
    LinkRow(title, sub, onClick) {
        SvgIcon(icon, size = 20.dp, color = tint, modifier = Modifier.clearAndSetSemantics {})
    }
}

/** A linha de vínculo: o [leading], o nome, a linha de baixo em mono e a seta, tudo partindo da primeira linha. */
@Composable
private fun LinkRow(
    title: String,
    sub: String,
    onClick: () -> Unit,
    leading: @Composable () -> Unit,
) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    Row(
        Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onClick).padding(vertical = 11.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalAlignment = Alignment.Top,
    ) {
        // O ícone de 20dp desce 1dp: o centro cai na primeira linha do título.
        Box(Modifier.size(20.dp).padding(top = 1.dp), contentAlignment = Alignment.Center) { leading() }
        Column(Modifier.weight(1f)) {
            Text(
                title,
                color = MaterialTheme.colorScheme.onBackground,
                fontSize = 15.sp,
                lineHeight = 22.sp,
                fontWeight = FontWeight.Medium,
            )
            Text(sub, color = muted, fontFamily = BraidMonoFont, fontSize = 12.sp, lineHeight = 18.sp)
        }
        SvgIcon(
            BraidIcons.chevronRight,
            size = 18.dp,
            color = muted,
            modifier = Modifier.padding(top = 2.dp).clearAndSetSemantics {},
        )
    }
}

@Composable
private fun RecordSection(
    artifact: Artifact,
    now: Instant,
) {
    Column {
        SectionLabel("Registro")
        FactRow("Criado", whenLabel(artifact.createdAt, now))
        FactRow("Última alteração", whenLabel(artifact.updatedAt, now))
    }
}
