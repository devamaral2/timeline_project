package app.braid.mobile.ui.accesskeys

import android.view.WindowManager
import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.BraidPullToRefresh
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.domain.accesskey.AccessKey
import app.braid.mobile.domain.accesskey.AccessKeyTexts
import app.braid.mobile.domain.accesskey.AccessKeyValidity
import app.braid.mobile.domain.accesskey.McpSetup
import app.braid.mobile.domain.accesskey.accessKeyCreatedLabel
import app.braid.mobile.domain.accesskey.accessKeyExpiryLabel
import app.braid.mobile.domain.accesskey.accessKeyLastUsedLabel
import app.braid.mobile.domain.accesskey.isAccessKeyExpired
import app.braid.mobile.ui.connections.ActionTone
import app.braid.mobile.ui.connections.EditorialActionButton
import app.braid.mobile.ui.documents.TextBox
import app.braid.mobile.ui.taskdetail.DetailTopBar
import app.braid.mobile.ui.taskdetail.Message
import app.braid.mobile.ui.taskdetail.NoticeLine
import app.braid.mobile.ui.taskdetail.Section
import java.time.Instant
import java.time.ZoneId

private val BlockCorner = RoundedCornerShape(4.dp)

/** O que a tela pede ao ViewModel; [onCopy] é a área de transferência do aparelho. */
data class AccessKeysActions(
    val onTypeName: (String) -> Unit,
    val onChooseValidity: (AccessKeyValidity) -> Unit,
    val onCreate: () -> Unit,
    val onDismissKey: () -> Unit,
    val onCopy: (target: String, value: String, done: String) -> Unit,
    val onAskRevoke: (String) -> Unit,
    val onCancelRevoke: () -> Unit,
    val onRevoke: (AccessKey) -> Unit,
    val onRefresh: () -> Unit,
    val onRetry: () -> Unit,
)

/** "Chaves de acesso" (Configurações > Chaves de acesso): a chave que liga o agente da pessoa ao MCP do app, como no web. */
@Composable
fun AccessKeysScreen(
    onBack: () -> Unit,
    viewModel: AccessKeysViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val context = LocalContext.current
    BackHandler(onBack = onBack)
    // Sair da tela apaga a chave inteira; girar o aparelho não.
    val activity = LocalActivity.current
    DisposableEffect(viewModel, activity) {
        onDispose {
            if (activity?.isChangingConfigurations != true) viewModel.forgetKey()
        }
    }
    SecureWindow(secure = state.newKey != null)
    val now = remember(state.keys) { viewModel.now() }
    AccessKeysContent(
        state = state,
        setups = viewModel.setups(state),
        now = now,
        zone = viewModel.zone,
        onBack = onBack,
        actions =
            AccessKeysActions(
                onTypeName = viewModel::typeName,
                onChooseValidity = viewModel::chooseValidity,
                onCreate = viewModel::create,
                onDismissKey = viewModel::dismissKey,
                onCopy = { target, value, done ->
                    // Com a chave à vista, todo texto copiado daqui a leva dentro.
                    val copied = copyToClipboard(context, AccessKeyTexts.TITLE, value, sensitive = state.newKey != null)
                    if (copied) viewModel.copied(target, done) else viewModel.copyFailed(target)
                },
                onAskRevoke = viewModel::askRevoke,
                onCancelRevoke = viewModel::cancelRevoke,
                onRevoke = viewModel::revoke,
                onRefresh = viewModel::refresh,
                onRetry = viewModel::retry,
            ),
    )
}

/**
 * Enquanto a chave inteira está na tela, o Android não a fotografa: nem a miniatura dos apps recentes, que fica gravada no
 * aparelho, nem captura ou gravação de tela.
 */
@Composable
private fun SecureWindow(secure: Boolean) {
    val window = LocalActivity.current?.window
    DisposableEffect(window, secure) {
        if (secure) window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        onDispose {
            if (secure) window?.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
        }
    }
}

@Composable
fun AccessKeysContent(
    state: AccessKeysUiState,
    setups: List<McpSetup>,
    now: Instant,
    zone: ZoneId,
    onBack: () -> Unit,
    actions: AccessKeysActions,
) {
    Column(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.statusBars)
            .imePadding()
            .semantics { contentDescription = AccessKeyTexts.TITLE },
    ) {
        DetailTopBar(title = "CONFIGURAÇÕES", onBack = onBack, backDescription = "Voltar para as configurações")
        BraidPullToRefresh(
            refreshing = state.refreshing,
            onRefresh = actions.onRefresh,
            modifier = Modifier.fillMaxWidth().weight(1f),
            enabled = state.phase == AccessKeysPhase.Ready || state.phase == AccessKeysPhase.Failed,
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
                Announcement(state.announcement)
                when (state.phase) {
                    AccessKeysPhase.Loading -> Message(AccessKeyTexts.LOADING)
                    AccessKeysPhase.Expired -> {
                        Message(AccessKeyTexts.SESSION_EXPIRED, alert = true)
                        EditorialActionButton(label = AccessKeyTexts.SIGN_IN_AGAIN, enabled = true, onClick = actions.onRetry)
                    }
                    AccessKeysPhase.Failed -> {
                        Message(AccessKeyTexts.LIST_FAILURE, alert = true)
                        EditorialActionButton(label = AccessKeyTexts.RETRY, enabled = true, onClick = actions.onRetry)
                    }
                    AccessKeysPhase.Ready -> {
                        state.listError?.let { NoticeLine(it) }
                        state.sections.forEach { section ->
                            key(section) {
                                when (section) {
                                    AccessKeysSection.NewKey -> NewKeySection(state, actions)
                                    AccessKeysSection.Setup -> SetupSection(state, setups, actions)
                                    AccessKeysSection.Create -> CreateSection(state, actions)
                                    AccessKeysSection.Keys -> KeysSection(state, now, zone, actions)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun Heading() {
    val scheme = MaterialTheme.colorScheme
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            text = AccessKeyTexts.EYEBROW.uppercase(),
            color = scheme.onSurfaceVariant,
            fontFamily = BraidMonoFont,
            fontSize = 12.sp,
            lineHeight = 16.sp,
            letterSpacing = 0.1.em,
        )
        Text(
            text = AccessKeyTexts.TITLE,
            modifier = Modifier.semantics { heading() },
            color = scheme.onBackground,
            style = MaterialTheme.typography.headlineLarge.copy(fontWeight = FontWeight.Normal, lineHeight = 36.sp),
        )
        Text(AccessKeyTexts.INTRO, color = scheme.onSurfaceVariant, fontSize = 14.sp, lineHeight = 20.sp)
    }
}

/** Só para o leitor de tela: o que mudou (copiada, revogada). */
@Composable
private fun Announcement(text: String) {
    Box(
        Modifier.size(1.dp).semantics {
            liveRegion = LiveRegionMode.Polite
            contentDescription = text
        },
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun NewKeySection(
    state: AccessKeysUiState,
    actions: AccessKeysActions,
) {
    val secret = state.newKey?.secret?.value ?: return
    Section(AccessKeyTexts.NEW_KEY_TITLE) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(
                AccessKeyTexts.NEW_KEY_WARNING,
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                color = MaterialTheme.colorScheme.onBackground,
                fontSize = 14.sp,
                lineHeight = 20.sp,
                fontWeight = FontWeight.SemiBold,
            )
            Fact(AccessKeyTexts.NEW_KEY_FIELD)
            CodeBlock(secret, selectable = state.copyFailed == COPY_KEY_TARGET)
            if (state.copyFailed == COPY_KEY_TARGET) NoticeLine(AccessKeyTexts.COPY_FAILURE)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                EditorialActionButton(
                    label = if (state.copied == COPY_KEY_TARGET) AccessKeyTexts.COPIED else AccessKeyTexts.COPY_KEY,
                    description = AccessKeyTexts.COPY_KEY,
                    enabled = true,
                    tone = ActionTone.PrimarySolid,
                    onClick = { actions.onCopy(COPY_KEY_TARGET, secret, AccessKeyTexts.KEY_COPIED) },
                )
                EditorialActionButton(label = AccessKeyTexts.DISMISS_KEY, enabled = true, onClick = actions.onDismissKey)
            }
        }
    }
}

@Composable
private fun SetupSection(
    state: AccessKeysUiState,
    setups: List<McpSetup>,
    actions: AccessKeysActions,
) {
    Section(AccessKeyTexts.SETUP_TITLE) {
        Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
            Fact(if (state.newKey != null) AccessKeyTexts.SETUP_WITH_KEY else AccessKeyTexts.SETUP_WITHOUT_KEY)
            setups.forEach { setup ->
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        setup.title,
                        modifier = Modifier.semantics { heading() },
                        color = MaterialTheme.colorScheme.onBackground,
                        fontSize = 15.sp,
                        lineHeight = 20.sp,
                        fontWeight = FontWeight.Medium,
                    )
                    Fact(setup.instruction)
                    // Seleção à mão só quando o botão falha: ela não marcaria a chave como sensível.
                    CodeBlock(setup.text, selectable = state.newKey == null || state.copyFailed == setup.id)
                    if (state.copyFailed == setup.id) NoticeLine(AccessKeyTexts.COPY_FAILURE)
                    EditorialActionButton(
                        label = if (state.copied == setup.id) AccessKeyTexts.COPIED else AccessKeyTexts.COPY,
                        description = AccessKeyTexts.copySetupLabel(setup.title),
                        enabled = true,
                        tone = ActionTone.PrimarySolid,
                        onClick = { actions.onCopy(setup.id, setup.text, AccessKeyTexts.setupCopied(setup.title)) },
                    )
                }
            }
        }
    }
}

/** O texto em mono, numa caixa, como o `pre` do web. */
@Composable
private fun CodeBlock(
    text: String,
    selectable: Boolean,
) {
    val scheme = MaterialTheme.colorScheme
    val block: @Composable () -> Unit = {
        Text(
            text,
            modifier =
                Modifier
                    .fillMaxWidth()
                    .background(scheme.surface, BlockCorner)
                    .border(1.dp, scheme.outline, BlockCorner)
                    .padding(horizontal = 12.dp, vertical = 10.dp),
            color = scheme.onBackground,
            fontFamily = BraidMonoFont,
            fontSize = 12.sp,
            lineHeight = 18.sp,
        )
    }
    if (selectable) SelectionContainer { block() } else block()
}

@Composable
private fun CreateSection(
    state: AccessKeysUiState,
    actions: AccessKeysActions,
) {
    Section(AccessKeyTexts.CREATE_TITLE) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Fact(AccessKeyTexts.NAME_FIELD)
            TextBox(
                value = state.name,
                onValueChange = actions.onTypeName,
                description = AccessKeyTexts.NAME_FIELD,
                placeholder = AccessKeyTexts.NAME_PLACEHOLDER,
                singleLine = true,
                enabled = true,
                capitalization = KeyboardCapitalization.Sentences,
            )
            Fact(AccessKeyTexts.VALIDITY_FIELD)
            ValiditySelect(state.validity, actions.onChooseValidity)
            state.formError?.let { NoticeLine(it) }
            EditorialActionButton(
                label = if (state.creating) AccessKeyTexts.CREATING else AccessKeyTexts.CREATE,
                enabled = !state.creating,
                tone = ActionTone.PrimarySolid,
                onClick = actions.onCreate,
            )
        }
    }
}

@Composable
private fun ValiditySelect(
    selectedValidity: AccessKeyValidity,
    onSelect: (AccessKeyValidity) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    Box {
        Row(
            Modifier
                .defaultMinSize(minHeight = 44.dp)
                .clip(BlockCorner)
                .border(1.dp, MaterialTheme.colorScheme.outline, BlockCorner)
                .clickable(role = Role.DropdownList) { open = true }
                .padding(horizontal = 14.dp)
                .semantics { contentDescription = "${AccessKeyTexts.VALIDITY_FIELD}: ${selectedValidity.label}" },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(selectedValidity.label, color = MaterialTheme.colorScheme.onBackground, fontSize = 14.sp, lineHeight = 20.sp)
            SvgIcon(BraidIcons.chevronDown, size = 14.dp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            AccessKeyValidity.entries.forEach { option ->
                DropdownMenuItem(
                    text = { Text(option.label, fontSize = 14.sp) },
                    trailingIcon =
                        if (option == selectedValidity) {
                            { SvgIcon(BraidIcons.check, size = 16.dp, color = MaterialTheme.colorScheme.onBackground) }
                        } else {
                            null
                        },
                    modifier = Modifier.semantics { selected = option == selectedValidity },
                    onClick = {
                        open = false
                        onSelect(option)
                    },
                )
            }
        }
    }
}

@Composable
private fun KeysSection(
    state: AccessKeysUiState,
    now: Instant,
    zone: ZoneId,
    actions: AccessKeysActions,
) {
    Section(AccessKeyTexts.LIST_TITLE, count = state.keys.size.toString()) {
        Column {
            if (state.keys.isEmpty()) {
                Fact(AccessKeyTexts.EMPTY, Modifier.padding(vertical = 8.dp))
            } else {
                HorizontalDivider(color = hairlineColor())
                state.keys.forEach { accessKey ->
                    key(accessKey.id) {
                        KeyRow(accessKey, state, now, zone, actions)
                        HorizontalDivider(color = hairlineColor())
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun KeyRow(
    accessKey: AccessKey,
    state: AccessKeysUiState,
    now: Instant,
    zone: ZoneId,
    actions: AccessKeysActions,
) {
    val scheme = MaterialTheme.colorScheme
    val idle = state.revoking == null
    Column(Modifier.fillMaxWidth().padding(vertical = 14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    accessKey.name,
                    color = scheme.onBackground,
                    fontSize = 15.sp,
                    lineHeight = 20.sp,
                    fontWeight = FontWeight.Medium,
                )
                Text(
                    AccessKeyTexts.lastFour(accessKey.lastFour),
                    color = braidTokens().faint,
                    fontFamily = BraidMonoFont,
                    fontSize = 12.sp,
                    lineHeight = 20.sp,
                )
            }
            Fact(accessKeyCreatedLabel(accessKey.createdAt, zone))
            Text(
                accessKeyExpiryLabel(accessKey.expiresAt, now, zone),
                color = if (isAccessKeyExpired(accessKey.expiresAt, now)) scheme.error else scheme.onSurfaceVariant,
                fontSize = 13.sp,
                lineHeight = 19.sp,
            )
            Fact(accessKeyLastUsedLabel(accessKey.lastUsedAt, zone))
        }
        if (state.confirming == accessKey.id) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    AccessKeyTexts.revokeConfirmation(accessKey.name),
                    modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                    color = scheme.onBackground,
                    fontSize = 13.5.sp,
                    lineHeight = 19.sp,
                )
                state.revokeError?.let { NoticeLine(it) }
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    EditorialActionButton(
                        label = if (state.revoking == accessKey.id) AccessKeyTexts.REVOKING else AccessKeyTexts.REVOKE_NOW,
                        enabled = idle,
                        tone = ActionTone.Danger,
                        confirming = true,
                        onClick = { actions.onRevoke(accessKey) },
                    )
                    EditorialActionButton(label = AccessKeyTexts.CANCEL, enabled = true, onClick = actions.onCancelRevoke)
                }
            }
        } else {
            EditorialActionButton(
                label = AccessKeyTexts.REVOKE,
                description = AccessKeyTexts.revokeLabel(accessKey.name),
                enabled = idle,
                tone = ActionTone.Danger,
                onClick = { actions.onAskRevoke(accessKey.id) },
            )
        }
    }
}

@Composable
private fun Fact(
    text: String,
    modifier: Modifier = Modifier,
) {
    Text(text, modifier = modifier, color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 13.sp, lineHeight = 19.sp)
}
