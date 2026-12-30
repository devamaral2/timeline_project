package app.braid.mobile.ui.folders

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.domain.machinefolders.FolderTexts
import app.braid.mobile.domain.machinefolders.MachineFolder
import app.braid.mobile.domain.machinefolders.folderFacts
import app.braid.mobile.ui.connections.ActionTone
import app.braid.mobile.ui.connections.EditorialActionButton
import app.braid.mobile.ui.settings.SettingsIcons
import app.braid.mobile.ui.taskdetail.Message
import app.braid.mobile.ui.taskdetail.NoticeLine

/** O que a escolha da pasta pede ao controlador. */
class FolderPickerActions(
    val onRetry: () -> Unit,
    val onSelectMachine: (String) -> Unit,
    val onEnter: (String) -> Unit,
    val onGoTo: (String) -> Unit,
    val onUp: () -> Unit,
    val onRetryListing: () -> Unit,
)

/** As ações ligadas a um [FolderPickerController]; [open] é o "Tentar de novo" dos computadores. */
fun FolderPickerController.actions(open: () -> Unit = ::open) =
    FolderPickerActions(
        onRetry = open,
        onSelectMachine = ::selectMachine,
        onEnter = ::enter,
        onGoTo = ::goTo,
        onUp = ::up,
        onRetryListing = ::retryListing,
    )

/**
 * A escolha de uma pasta do computador, no projeto novo e nos detalhes do projeto, como o `FolderPicker.tsx` do web: o
 * computador, a trilha e as pastas, e o botão "Usar esta pasta" na pasta em que se está. Fica dentro de uma tela que rola, então
 * não é uma lista preguiçosa. [children] é o que quem usa tem a dizer ao lado do botão (o erro da ligação). O voltar do sistema
 * sobe uma pasta enquanto ela está à vista numa subpasta. A pasta de outro projeto também serve; só a que já é de [projectId] não se
 * usa de novo.
 */
@Composable
fun FolderPicker(
    state: FolderPickerState,
    actions: FolderPickerActions,
    busy: Boolean,
    onUse: (ChosenFolder) -> Unit,
    modifier: Modifier = Modifier,
    projectId: String? = null,
    children: @Composable () -> Unit = {},
) {
    BackHandler(enabled = state.canGoUp && !busy, onBack = actions.onUp)
    Column(modifier, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        when (state.phase) {
            PickerPhase.Closed, PickerPhase.Loading -> Message(FolderTexts.LOADING_MACHINES)
            PickerPhase.Failed -> Unavailable(FolderTexts.MACHINES_FAILED, alert = true, onRetry = actions.onRetry)
            PickerPhase.NoMachines -> Unavailable(FolderTexts.NO_MACHINES, alert = false, onRetry = actions.onRetry)
            PickerPhase.AllOffline -> Unavailable(FolderTexts.ALL_OFFLINE, alert = false, onRetry = actions.onRetry)
            PickerPhase.Ready -> {
                Machines(state, busy, actions.onSelectMachine)
                Crumbs(state, busy, actions.onGoTo)
                when (val listing = state.listing) {
                    FolderListing.Loading -> Message(FolderTexts.LOADING)
                    is FolderListing.Failed -> {
                        NoticeLine(listing.message)
                        EditorialActionButton(label = FolderTexts.RETRY, enabled = true, onClick = actions.onRetryListing)
                    }
                    is FolderListing.Ready -> {
                        val here = state.here()
                        val owner = listing.data.project
                        val mine = owner != null && owner.id == projectId
                        if (owner != null) {
                            Fact(
                                if (mine) FolderTexts.already(owner.name) else FolderTexts.shared(owner.name),
                                Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                            )
                        }
                        when {
                            mine -> Unit
                            here != null ->
                                EditorialActionButton(
                                    label = FolderTexts.USE,
                                    enabled = !busy,
                                    tone = ActionTone.PrimarySolid,
                                    onClick = { onUse(here) },
                                )
                            else -> Fact(FolderTexts.USE_HINT)
                        }
                        children()
                        Folders(listing.data.folders, busy, actions.onEnter)
                        if (listing.data.truncated) Fact(FolderTexts.truncated(listing.data.folders.size))
                    }
                }
            }
        }
    }
}

@Composable
private fun Unavailable(
    text: String,
    alert: Boolean,
    onRetry: () -> Unit,
) {
    Message(text, alert = alert)
    EditorialActionButton(label = FolderTexts.RETRY, enabled = true, onClick = onRetry)
}

/** Os computadores: o desligado aparece com o "visto há" e não se escolhe. */
@Composable
private fun Machines(
    state: FolderPickerState,
    busy: Boolean,
    onSelect: (String) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    Column(Modifier.semantics { contentDescription = FolderTexts.MACHINES }) {
        HorizontalDivider(color = hairlineColor())
        state.machines.forEach { machine ->
            key(machine.id) {
                val chosen = machine.id == state.machineId
                Row(
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .selectable(selected = chosen, enabled = machine.online && !busy, role = Role.Button) { onSelect(machine.id) }
                        .padding(vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    SvgIcon(
                        SettingsIcons.monitor,
                        size = 18.dp,
                        color = if (machine.online) scheme.onBackground else scheme.onSurfaceVariant,
                        modifier = Modifier.clearAndSetSemantics {},
                    )
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(
                            machine.name,
                            color = if (machine.online) scheme.onBackground else scheme.onSurfaceVariant,
                            fontSize = 15.sp,
                            lineHeight = 20.sp,
                            fontWeight = FontWeight.Medium,
                        )
                        Fact(machine.status)
                    }
                    if (chosen) {
                        SvgIcon(
                            BraidIcons.check,
                            size = 18.dp,
                            color = braidTokens().brand,
                            modifier = Modifier.clearAndSetSemantics {},
                        )
                    }
                }
                HorizontalDivider(color = hairlineColor())
            }
        }
    }
}

/** A trilha até a pasta: tocar numa anterior volta a ela, e a última é onde se está. O foco vai para ela ao mudar de pasta. */
@Composable
private fun Crumbs(
    state: FolderPickerState,
    busy: Boolean,
    onGoTo: (String) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val crumbs = state.crumbs
    val here = remember { FocusRequester() }
    // A pasta em que o foco já está: a primeira não o pede, para a tela não abrir no meio.
    val focusedPath = remember { mutableStateOf(state.path) }
    LaunchedEffect(state.path) {
        if (focusedPath.value == state.path) return@LaunchedEffect
        focusedPath.value = state.path
        runCatching { here.requestFocus() }
    }
    Row(
        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).semantics { contentDescription = FolderTexts.PATH },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        crumbs.forEachIndexed { index, crumb ->
            val last = index == crumbs.lastIndex
            if (index > 0) {
                SvgIcon(
                    BraidIcons.chevronRight,
                    size = 16.dp,
                    color = scheme.onSurfaceVariant,
                    modifier = Modifier.padding(horizontal = 2.dp).clearAndSetSemantics {},
                )
            }
            Box(
                Modifier
                    .heightIn(min = 44.dp)
                    .then(
                        if (last) {
                            Modifier.focusRequester(here).focusable().semantics { selected = true }
                        } else {
                            Modifier.clickable(enabled = !busy, role = Role.Button) { onGoTo(crumb.path) }
                        },
                    ).padding(horizontal = 8.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    crumb.name,
                    color = if (last) scheme.onBackground else scheme.onSurfaceVariant,
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                    fontWeight = if (last) FontWeight.SemiBold else FontWeight.Normal,
                    maxLines = 1,
                )
            }
        }
    }
}

@Composable
private fun Folders(
    folders: List<MachineFolder>,
    busy: Boolean,
    onEnter: (String) -> Unit,
) {
    if (folders.isEmpty()) {
        Fact(FolderTexts.EMPTY, Modifier.padding(vertical = 8.dp))
        return
    }
    val scheme = MaterialTheme.colorScheme
    Column(Modifier.semantics { contentDescription = FolderTexts.FOLDERS }) {
        HorizontalDivider(color = hairlineColor())
        folders.forEach { folder ->
            key(folder.name) {
                val facts = folderFacts(folder)
                Row(
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .clickable(enabled = !busy, role = Role.Button) { onEnter(folder.name) }
                        .semantics(mergeDescendants = true) {
                            contentDescription = listOf(FolderTexts.enter(folder.name), facts).filter { it.isNotEmpty() }.joinToString(", ")
                        }.padding(vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    SvgIcon(
                        if (folder.repository) SettingsIcons.folderGit2 else SettingsIcons.folder,
                        size = 18.dp,
                        color = if (folder.repository) braidTokens().brand else scheme.onSurfaceVariant,
                        modifier = Modifier.clearAndSetSemantics {},
                    )
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(folder.name, color = scheme.onBackground, fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.Medium)
                        if (facts.isNotEmpty()) Fact(facts)
                    }
                    SvgIcon(
                        BraidIcons.chevronRight,
                        size = 16.dp,
                        color = scheme.onSurfaceVariant,
                        modifier = Modifier.clearAndSetSemantics {},
                    )
                }
                HorizontalDivider(color = hairlineColor())
            }
        }
    }
}

/** Uma linha de apoio, em cinza. */
@Composable
internal fun Fact(
    text: String,
    modifier: Modifier = Modifier,
) {
    Text(text, modifier = modifier, color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 13.sp, lineHeight = 19.sp)
}
