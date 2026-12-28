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
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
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
import app.braid.mobile.domain.agents.AgentTexts
import app.braid.mobile.domain.agents.ReadableFile
import app.braid.mobile.domain.agents.textPieces

/** Os arquivos de uma skill ou do agente (ADR 0098), por cima da ficha: um por linha, com o principal já aberto. */
@Composable
internal fun FileReaderPanel(
    reader: FileReader,
    viewModel: AgentFormViewModel,
    wide: Boolean,
    reduced: Boolean,
) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    SheetPanel(reader.target.title, viewModel::closeReader, wide, reduced) {
        Column(Modifier.weight(1f).fillMaxWidth().padding(start = 20.dp, end = 20.dp, top = 4.dp, bottom = 16.dp)) {
            Text(reader.target.note, Modifier.padding(bottom = 16.dp), color = muted, style = SmallText)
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
                else -> Files(files, reader.open, viewModel::toggleFile)
            }
        }
    }
}

/** O nome do arquivo aberto fica no alto enquanto o texto dele rola. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ColumnScope.Files(
    files: List<ReadableFile>,
    open: Set<String>,
    onToggle: (String) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val shape = RoundedCornerShape(14.dp)
    val pieces = remember(files) { files.associate { it.path to textPieces(it.content) } }
    LazyColumn(
        Modifier
            .weight(1f, fill = false)
            .fillMaxWidth()
            .clip(shape)
            .border(1.dp, scheme.outline, shape),
    ) {
        files.forEachIndexed { index, file ->
            stickyHeader(key = file.path) { FileHead(file.path, file.path in open, divided = index > 0) { onToggle(file.path) } }
            if (file.path !in open) return@forEachIndexed
            items(pieces.getValue(file.path)) { piece ->
                Text(
                    piece,
                    Modifier.fillMaxWidth().padding(horizontal = 14.dp),
                    color = scheme.onBackground,
                    fontFamily = BraidMonoFont,
                    fontSize = 13.sp,
                    lineHeight = 20.sp,
                )
            }
            item { Spacer(Modifier.height(16.dp)) }
        }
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
