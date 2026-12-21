package app.braid.mobile.ui.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.LocalBraidBlackTheme
import app.braid.mobile.core.designsystem.LocalBraidDarkTheme
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.core.designsystem.braidBrand
import app.braid.mobile.domain.settings.ThemeChoice
import app.braid.mobile.ui.reminders.ReminderCheckSection

/** Quanto a barra inferior (dock de 66dp com o respiro de baixo) ocupa: a tela termina logo acima dela, como o chat. */
private val DockReserve = 90.dp

/**
 * "Configurações", aberta pelo `/configuracoes` do chat: a escolha de tema (Claro, Escuro ou Preto), o assistente do celular, as linhas de [SettingsLink], o "Sair da conta" e os ajustes dos lembretes.
 * [onBack] volta ao chat; [onOpen] abre a tela da linha tocada; ao sair, a sessão perdida leva ao login pela navegação.
 */
@Composable
fun SettingsScreen(
    viewModel: SettingsViewModel,
    onBack: () -> Unit,
    onOpen: (SettingsLink) -> Unit,
    modifier: Modifier = Modifier,
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    // A tela mostra o que o tema ativo é: o escolhido, ou o do sistema enquanto não há escolha.
    val theme =
        when {
            LocalBraidBlackTheme.current -> ThemeChoice.Black
            LocalBraidDarkTheme.current -> ThemeChoice.Dark
            else -> ThemeChoice.Light
        }
    val assistant = rememberAssistantRole()
    // A tela abre por cima do chat, pelo comando recém-digitado: o teclado dele cobriria metade dos ajustes.
    val focus = LocalFocusManager.current
    LaunchedEffect(focus) { focus.clearFocus() }
    SettingsContent(
        theme = theme,
        assistantHeld = assistant.held,
        onAssistant = assistant::request,
        signedIn = state.signedIn,
        signingOut = state.signingOut,
        onBack = onBack,
        onOpen = onOpen,
        onTheme = viewModel::selectTheme,
        onSignOut = viewModel::signOut,
        modifier = modifier,
        reminders = { ReminderCheckSection() },
    )
}

@Composable
fun SettingsContent(
    theme: ThemeChoice,
    assistantHeld: Boolean,
    onAssistant: () -> Unit,
    signedIn: Boolean,
    signingOut: Boolean,
    onBack: () -> Unit,
    onOpen: (SettingsLink) -> Unit,
    onTheme: (ThemeChoice) -> Unit,
    onSignOut: () -> Unit,
    modifier: Modifier = Modifier,
    reminders: @Composable () -> Unit = {},
) {
    val scheme = MaterialTheme.colorScheme
    val density = LocalDensity.current
    val bottom = DockReserve + with(density) { WindowInsets.navigationBars.getBottom(density).toDp() }
    Column(
        modifier
            .fillMaxSize()
            .background(scheme.background)
            .pointerInput(Unit) { detectTapGestures { } }
            .windowInsetsPadding(WindowInsets.statusBars)
            .padding(start = 16.dp, end = 16.dp, bottom = bottom)
            .semantics { contentDescription = "Configurações" },
    ) {
        Box(
            Modifier
                .padding(top = 8.dp)
                .size(44.dp)
                .clickable(role = Role.Button, onClick = onBack)
                .semantics { contentDescription = "Voltar para o chat" },
            contentAlignment = Alignment.Center,
        ) {
            SvgIcon(BraidIcons.arrowLeft, size = 22.dp, color = scheme.onBackground, modifier = Modifier.clearAndSetSemantics {})
        }
        Text(
            text = "Configurações",
            modifier = Modifier.padding(start = 8.dp, top = 12.dp, bottom = 12.dp),
            color = scheme.onBackground,
            fontSize = 15.sp,
            lineHeight = 20.sp,
            fontWeight = FontWeight.SemiBold,
        )
        Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            ThemeChoices(theme = theme, onTheme = onTheme)
            SettingsRow(
                icon = SettingsIcons.mic,
                label = if (assistantHeld) "Assistente do celular: Braid" else "Usar como assistente do celular",
                enabled = true,
                onClick = onAssistant,
            )
            if (signedIn) {
                // As contas, as chaves e o resto são de quem entrou, como os lembretes.
                for (link in SettingsLink.entries) {
                    SettingsRow(
                        icon = link.icon,
                        label = link.label,
                        enabled = true,
                        onClick = { onOpen(link) },
                        detail = link.detail,
                        chevron = true,
                    )
                }
                SettingsRow(icon = SettingsIcons.logOut, label = "Sair da conta", enabled = !signingOut, onClick = onSignOut)
                // Os lembretes são de quem entrou: sem sessão não há nenhum para chegar.
                reminders()
            }
        }
    }
}

/** Claro, Escuro e Preto lado a lado; o do tema ativo leva a cor da marca na borda e no ícone. */
@Composable
private fun ThemeChoices(
    theme: ThemeChoice,
    onTheme: (ThemeChoice) -> Unit,
) {
    val options =
        listOf(
            Triple(ThemeChoice.Light, "Claro", SettingsIcons.sun),
            Triple(ThemeChoice.Dark, "Escuro", SettingsIcons.moon),
            Triple(ThemeChoice.Black, "Preto", SettingsIcons.sunMoon),
        )
    Row(
        Modifier.fillMaxWidth().selectableGroup().semantics { contentDescription = "Tema" },
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        for ((choice, label, icon) in options) {
            val selected = theme == choice
            val shape = RoundedCornerShape(14.dp)
            Row(
                Modifier
                    .weight(1f)
                    .heightIn(min = 48.dp)
                    .background(if (selected) MaterialTheme.colorScheme.surfaceVariant else Color.Transparent, shape)
                    .border(1.dp, if (selected) braidBrand() else MaterialTheme.colorScheme.outline, shape)
                    .selectable(selected = selected, role = Role.RadioButton, onClick = { onTheme(choice) })
                    .padding(horizontal = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                SvgIcon(
                    icon,
                    size = 18.dp,
                    color = if (selected) braidBrand() else MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.clearAndSetSemantics {},
                )
                Text(text = label, color = MaterialTheme.colorScheme.onBackground, fontSize = 15.sp, lineHeight = 20.sp)
            }
        }
    }
}

@Composable
private fun SettingsRow(
    icon: List<SvgPart>,
    label: String,
    enabled: Boolean,
    onClick: () -> Unit,
    detail: String? = null,
    chevron: Boolean = false,
) {
    val scheme = MaterialTheme.colorScheme
    val shape = RoundedCornerShape(14.dp)
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .alpha(if (enabled) 1f else 0.5f)
            .border(1.dp, scheme.outline, shape)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        SvgIcon(icon, size = 18.dp, color = scheme.onSurfaceVariant, modifier = Modifier.clearAndSetSemantics {})
        Column(Modifier.weight(1f).padding(vertical = if (detail != null) 8.dp else 0.dp)) {
            Text(text = label, color = scheme.onBackground, fontSize = 15.sp, lineHeight = 20.sp)
            detail?.let { Text(text = it, color = scheme.onSurfaceVariant, fontSize = 12.sp, lineHeight = 16.sp) }
        }
        if (chevron) {
            SvgIcon(BraidIcons.chevronRight, size = 18.dp, color = scheme.onSurfaceVariant, modifier = Modifier.clearAndSetSemantics {})
        }
    }
}
