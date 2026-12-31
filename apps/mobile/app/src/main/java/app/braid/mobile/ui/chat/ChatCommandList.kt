package app.braid.mobile.ui.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.LocalBraidBlackTheme
import app.braid.mobile.core.designsystem.LocalBraidDarkTheme
import app.braid.mobile.core.designsystem.ProjectMark
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.core.designsystem.SvgPart
import app.braid.mobile.core.designsystem.braidTokens
import app.braid.mobile.domain.chat.ChatCommand
import app.braid.mobile.domain.chat.ChatCommandItem
import app.braid.mobile.domain.chat.CommandAgent
import app.braid.mobile.domain.chat.CommandChoice
import app.braid.mobile.domain.chat.CommandProjects
import app.braid.mobile.domain.chat.NO_THEME_TEXT
import app.braid.mobile.domain.chat.PersonCommandSource
import app.braid.mobile.domain.chat.commandOwnersText
import app.braid.mobile.domain.settings.ThemeChoice
import app.braid.mobile.ui.picker.AgentIcon
import app.braid.mobile.ui.settings.SettingsIcons

internal fun commandIcon(command: ChatCommand): List<SvgPart> =
    when (command) {
        ChatCommand.Task -> BraidIcons.calendarDays
        ChatCommand.Document -> BraidIcons.fileText
        ChatCommand.Search -> BraidIcons.search
        ChatCommand.Notifications -> ChatIcons.bell
        ChatCommand.Settings -> ChatIcons.settings
        ChatCommand.New -> ChatIcons.newConversation
        ChatCommand.Resume -> ChatIcons.history
        ChatCommand.Model -> ChatIcons.sliders
        ChatCommand.Direct -> ChatIcons.messageCircle
        ChatCommand.Leave -> ChatIcons.undo
        ChatCommand.Theme -> ChatIcons.palette
        ChatCommand.Projects -> ChatIcons.folder
        ChatCommand.Providers -> SettingsIcons.sparkles
        ChatCommand.Connections -> SettingsIcons.plug
        ChatCommand.Agents -> SettingsIcons.bot
        ChatCommand.Computer -> SettingsIcons.monitor
        ChatCommand.Vault -> SettingsIcons.vault
        ChatCommand.Repositories -> SettingsIcons.gitBranch
    }

private fun sourceIcon(source: PersonCommandSource): List<SvgPart> =
    when (source) {
        PersonCommandSource.Chat -> ChatIcons.messageCircle
        PersonCommandSource.Skill -> ChatIcons.bookOpen
        PersonCommandSource.Mcp -> ChatIcons.server
    }

/** A altura máxima da lista da barra "/" (`max-height: min(52vh, 440px)` do web): o resto rola. */
private val CommandListMaxHeight = 440.dp

private val CommandRowShape = RoundedCornerShape(9.dp)

/** Quantos ícones de agente cabem na linha; os demais viram "+2". */
private const val MAX_AGENT_ICONS = 3

/**
 * A lista da barra "/" (ADR 0106): os comandos que ainda casam com o que foi digitado, por grupo. São dezenas, então ela rola em
 * vez de empurrar a conversa. A primeira linha é a que enviar escolhe; o título de cada grupo só aparece quando há mais de um.
 */
@Composable
internal fun CommandList(
    matches: List<ChatCommandItem>,
    /** O que se escolhe na lista (`/projects `): sem nenhuma linha, ela diz por quê. */
    choice: CommandChoice?,
    projects: CommandProjects,
    onTap: (ChatCommandItem) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val containerShape = RoundedCornerShape(14.dp)
    val scroll = rememberScrollState()
    // A linha marcada (a primeira) fica sempre à vista quando a lista muda com o que é digitado.
    val highlighted = matches.firstOrNull()
    LaunchedEffect(highlighted) { scroll.scrollTo(0) }
    val grouped = matches.distinctBy { it.group }.size > 1
    BoxWithConstraints(Modifier.fillMaxSize().semantics { contentDescription = "Comandos" }) {
        // O argumento de um comando não passa de 40% da linha: o resto termina em reticências.
        val hintMax = maxWidth * 0.4f
        Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.Bottom) {
            Column(
                Modifier
                    .weight(1f, fill = false)
                    .heightIn(max = CommandListMaxHeight)
                    .fillMaxWidth()
                    .clip(containerShape)
                    .background(scheme.surface, containerShape)
                    .border(1.dp, scheme.outline, containerShape)
                    .verticalScroll(scroll)
                    .padding(4.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                if (matches.isEmpty()) CommandHint(if (choice == CommandChoice.Theme) NO_THEME_TEXT else projects.status.text)
                for ((index, item) in matches.withIndex()) {
                    if (grouped && matches.getOrNull(index - 1)?.group != item.group) CommandGroup(item.group)
                    CommandRow(highlighted = index == 0, onClick = { onTap(item) }) {
                        when (item) {
                            is ChatCommandItem.App -> AppCommand(item.command)
                            is ChatCommandItem.Option -> CommandChoiceRow(item, projects)
                            is ChatCommandItem.Person ->
                                TypedCommandText(sourceIcon(item.command.source), item.command.name, item.hint()) {
                                    if (item.command.agents.isEmpty()) {
                                        ArgumentHint(item.command.argumentHint, hintMax)
                                    } else {
                                        CommandAgents(item.command.agents)
                                    }
                                }
                            is ChatCommandItem.Claude ->
                                TypedCommandText(ChatIcons.terminal, item.command.name, item.command.description) {
                                    ArgumentHint(item.command.argumentHint, hintMax)
                                }
                        }
                    }
                }
            }
        }
    }
}

/** O rótulo só entra quando diz algo além do nome. */
private fun ChatCommandItem.Person.hint(): String =
    listOf(command.label.takeIf { it != command.name }.orEmpty(), command.description).filter { it.isNotEmpty() }.joinToString(" · ")

@Composable
private fun CommandGroup(title: String) {
    Text(
        text = title.uppercase(),
        modifier = Modifier.padding(start = 10.dp, end = 10.dp, top = 10.dp, bottom = 4.dp).semantics { heading() },
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        fontFamily = BraidMonoFont,
        fontSize = 11.5.sp,
        letterSpacing = 0.09.em,
    )
}

@Composable
private fun CommandHint(text: String) {
    Text(
        text = text,
        modifier = Modifier.padding(horizontal = 10.dp, vertical = 12.dp).semantics { liveRegion = LiveRegionMode.Polite },
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        fontSize = 13.sp,
    )
}

@Composable
private fun CommandRow(
    highlighted: Boolean,
    onClick: () -> Unit,
    content: @Composable RowScope.() -> Unit,
) {
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .clip(CommandRowShape)
            .background(if (highlighted) MaterialTheme.colorScheme.secondaryContainer else Color.Transparent, CommandRowShape)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 7.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
        content = content,
    )
}

/** Um comando do app: o ícone, o nome e a dica, e o `/slug` na cor da marca. */
@Composable
private fun RowScope.AppCommand(command: ChatCommand) {
    val scheme = MaterialTheme.colorScheme
    SvgIcon(commandIcon(command), size = 18.dp, color = scheme.onSurfaceVariant, strokeWidth = 1.75f)
    Column(Modifier.weight(1f)) {
        Text(text = command.label, color = scheme.onBackground, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
        Text(text = command.hint, color = scheme.onSurfaceVariant, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
    Text(text = "/${command.slug}", color = braidTokens().brandAccent, fontFamily = BraidMonoFont, fontSize = 11.5.sp)
}

/** Um tema (com a marca no que está em uso) ou um projeto da pessoa, no segundo passo do comando. */
@Composable
private fun RowScope.CommandChoiceRow(
    item: ChatCommandItem.Option,
    projects: CommandProjects,
) {
    val scheme = MaterialTheme.colorScheme
    val project = projects.items.firstOrNull { it.id == item.option.value }.takeIf { item.command.chooses == CommandChoice.Project }
    if (project != null) {
        ProjectMark(project, size = 20.dp)
    } else {
        SvgIcon(commandIcon(item.command), size = 18.dp, color = scheme.onSurfaceVariant, strokeWidth = 1.75f)
    }
    Text(
        text = item.option.label,
        modifier = Modifier.weight(1f),
        color = scheme.onBackground,
        fontSize = 14.sp,
        fontWeight = FontWeight.SemiBold,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
    )
    val shownTheme =
        when {
            LocalBraidBlackTheme.current -> ThemeChoice.Black
            LocalBraidDarkTheme.current -> ThemeChoice.Dark
            else -> ThemeChoice.Light
        }
    if (item.command.chooses == CommandChoice.Theme && item.option.value == shownTheme.code) {
        SvgIcon(
            BraidIcons.check,
            modifier = Modifier.semantics { contentDescription = "Em uso" },
            size = 18.dp,
            color = scheme.onSurfaceVariant,
            strokeWidth = 1.75f,
        )
    }
}

/** Um comando que vai como mensagem: o ícone do tipo, o `/nome` em mono e a descrição numa linha; o texto longo termina em reticências. */
@Composable
private fun RowScope.TypedCommandText(
    icon: List<SvgPart>,
    name: String,
    description: String,
    end: @Composable () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    SvgIcon(icon, size = 18.dp, color = scheme.onSurfaceVariant, strokeWidth = 1.75f)
    Column(Modifier.weight(1f)) {
        Text(
            text = "/$name",
            color = scheme.onBackground,
            fontFamily = BraidMonoFont,
            fontSize = 13.sp,
            fontWeight = FontWeight.Medium,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        if (description.isNotEmpty()) {
            Text(text = description, color = scheme.onSurfaceVariant, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
    end()
}

@Composable
private fun ArgumentHint(
    text: String,
    max: Dp,
) {
    if (text.isEmpty()) return
    Text(
        text = text,
        modifier = Modifier.widthIn(max = max),
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        fontFamily = BraidMonoFont,
        fontSize = 11.5.sp,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
    )
}

/** Os agentes que têm o comando: é um deles que vai atender. Com um só, o ícone dele basta para saber quem. */
@Composable
private fun CommandAgents(agents: List<CommandAgent>) {
    val accent = braidTokens().brandAccent
    val text = commandOwnersText(agents)
    Row(
        Modifier.clearAndSetSemantics { contentDescription = text },
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        for (agent in agents.take(MAX_AGENT_ICONS)) AgentIcon(agent.icon, size = 18.dp, color = accent)
        val rest = agents.size - MAX_AGENT_ICONS
        if (rest > 0) Text(text = "+$rest", color = accent, fontFamily = BraidMonoFont, fontSize = 11.5.sp)
    }
}

/** Quem vai atender o comando que já está no campo, enquanto o pedido é escrito. */
@Composable
internal fun CommandOwners(
    agents: List<CommandAgent>,
    modifier: Modifier = Modifier,
) {
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
        for (agent in agents.take(MAX_AGENT_ICONS)) AgentIcon(agent.icon, size = 16.dp, color = braidTokens().brandAccent)
        Text(text = commandOwnersText(agents), color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 12.5.sp, lineHeight = 18.sp)
    }
}
