package app.braid.mobile.ui.agents

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidIcons
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.SvgIcon
import app.braid.mobile.domain.agentfile.SummaryLine
import app.braid.mobile.domain.agentfile.splitFrontmatter
import app.braid.mobile.domain.agents.AgentTexts
import app.braid.mobile.domain.agents.ReadableFile
import app.braid.mobile.domain.agents.isMarkdownFile
import app.braid.mobile.domain.agents.linkedFile
import app.braid.mobile.domain.agents.textPieces
import app.braid.mobile.domain.markdown.MarkdownBlock
import app.braid.mobile.domain.markdown.parseMarkdown
import app.braid.mobile.ui.agentfile.FileSummary
import app.braid.mobile.ui.documents.LocalOpenLink
import app.braid.mobile.ui.documents.MarkdownBlockView
import app.braid.mobile.ui.documents.MarkdownImages
import app.braid.mobile.ui.documents.OpenLink

/**
 * Os arquivos de uma skill ou do agente (ADR 0108), por cima da ficha: um por linha, com o principal já aberto. O markdown
 * abre formatado, com o texto bruto a um toque, e um link para outro arquivo da lista o abre aqui mesmo.
 */
@Composable
internal fun FileReaderPanel(
    reader: FileReader,
    viewModel: AgentFormViewModel,
    wide: Boolean,
    reduced: Boolean,
) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val markdown = reader.files.orEmpty().any { isMarkdownFile(it.path) }
    SheetPanel(
        reader.target.title,
        viewModel::closeReader,
        wide,
        reduced,
        action = { if (markdown) PanelAction(if (reader.raw) AgentTexts.RENDERED_FILES else AgentTexts.RAW_FILES, viewModel::toggleRaw) },
    ) {
        Column(Modifier.weight(1f).fillMaxWidth().padding(start = 20.dp, end = 20.dp, top = 4.dp, bottom = 16.dp)) {
            Text(reader.target.hint, Modifier.padding(bottom = 16.dp), color = muted, style = SmallText)
            val files = reader.files
            when {
                reader.failed -> {
                    FieldError(AgentTexts.FILES_FAILED)
                    Spacer(Modifier.height(12.dp))
                    ActionButton(AgentTexts.RETRY, busy = false, onClick = viewModel::retryFiles)
                }
                files == null ->
                    Text(
                        AgentTexts.FILES_LOADING,
                        Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                        color = muted,
                        style = SmallText,
                    )
                else -> Files(files, reader, reduced, viewModel::toggleFile, viewModel::openFile)
            }
        }
    }
}

/** O texto de um arquivo aberto, em partes que a lista desenha aos poucos: um arquivo grande não cabe num item só. */
internal sealed interface FilePart {
    data class Piece(
        val text: String,
    ) : FilePart

    data class Summary(
        val lines: List<SummaryLine>,
    ) : FilePart

    data class Block(
        val block: MarkdownBlock,
    ) : FilePart
}

internal fun partsOf(
    file: ReadableFile,
    raw: Boolean,
): List<FilePart> {
    if (raw || !isMarkdownFile(file.path)) return textPieces(file.content).map(FilePart::Piece)
    val (summary, body) = splitFrontmatter(file.content)
    val blocks = parseMarkdown(body, images = true).map(FilePart::Block)
    return if (summary.isEmpty()) blocks else listOf(FilePart.Summary(summary)) + blocks
}

private fun openLinkFrom(
    paths: List<String>,
    from: String,
    onOpen: (String) -> Unit,
): OpenLink = { href -> linkedFile(paths, from, href)?.let { path -> { onOpen(path) } } }

/** O nome do arquivo aberto fica no alto enquanto o texto dele rola. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ColumnScope.Files(
    files: List<ReadableFile>,
    reader: FileReader,
    reduced: Boolean,
    onToggle: (String) -> Unit,
    onOpen: (String) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val shape = RoundedCornerShape(14.dp)
    val list = rememberLazyListState()
    val open = files.filter { it.path in reader.open }
    val parts = open.associate { file -> file.path to key(file.path) { remember(file, reader.raw) { partsOf(file, reader.raw) } } }
    // O arquivo que um link acabou de abrir vem para o alto depois que o texto dele entra na lista.
    var cited by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(cited, reader.open) {
        val path = cited?.takeIf { it in reader.open } ?: return@LaunchedEffect
        val index = files.takeWhile { it.path != path }.sumOf { file -> 1 + (parts[file.path]?.let { it.size + 1 } ?: 0) }
        if (reduced) list.scrollToItem(index) else list.animateScrollToItem(index)
        cited = null
    }
    val links =
        remember(files, onOpen) {
            val paths = files.map(ReadableFile::path)
            paths.associateWith { from ->
                openLinkFrom(paths, from) { path ->
                    onOpen(path)
                    cited = path
                }
            }
        }
    MarkdownImages {
        LazyColumn(
            Modifier
                .weight(1f, fill = false)
                .fillMaxWidth()
                .clip(shape)
                .border(1.dp, scheme.outline, shape),
            state = list,
        ) {
            files.forEachIndexed { index, file ->
                stickyHeader(key = file.path) { FileHead(file.path, file.path in parts, divided = index > 0) { onToggle(file.path) } }
                val shown = parts[file.path] ?: return@forEachIndexed
                itemsIndexed(shown) { position, part ->
                    CompositionLocalProvider(LocalOpenLink provides links[file.path]) { FilePartView(part, first = position == 0) }
                }
                item { Spacer(Modifier.height(16.dp)) }
            }
        }
    }
}

@Composable
internal fun FilePartView(
    part: FilePart,
    first: Boolean,
) {
    val inset = Modifier.fillMaxWidth().padding(horizontal = 14.dp)
    when (part) {
        is FilePart.Piece ->
            Text(
                part.text,
                inset,
                color = MaterialTheme.colorScheme.onBackground,
                fontFamily = BraidMonoFont,
                fontSize = 13.sp,
                lineHeight = 20.sp,
            )
        is FilePart.Summary -> Box(inset.padding(top = 4.dp, bottom = 4.dp)) { FileSummary(part.lines) }
        is FilePart.Block -> Box(inset.padding(top = if (first) 4.dp else 12.dp)) { MarkdownBlockView(part.block) }
    }
}

@Composable
private fun FileHead(
    path: String,
    open: Boolean,
    divided: Boolean,
    onClick: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    Column(Modifier.fillMaxWidth().background(scheme.surface)) {
        if (divided) Box(Modifier.fillMaxWidth().height(1.dp).background(scheme.outline))
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 52.dp)
                .clickable(role = Role.Button, onClick = onClick)
                .semantics { stateDescription = if (open) "Aberto" else "Fechado" }
                .padding(horizontal = 14.dp, vertical = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(path, Modifier.weight(1f), color = scheme.onBackground, fontFamily = BraidMonoFont, fontSize = 14.sp, lineHeight = 20.sp)
            SvgIcon(if (open) BraidIcons.chevronUp else BraidIcons.chevronDown, size = 18.dp, color = scheme.onSurfaceVariant)
        }
    }
}
