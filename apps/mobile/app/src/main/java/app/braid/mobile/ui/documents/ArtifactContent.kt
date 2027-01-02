package app.braid.mobile.ui.documents

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.domain.artifact.AgentFileData
import app.braid.mobile.domain.artifact.Artifact
import app.braid.mobile.domain.artifact.TextData
import app.braid.mobile.domain.artifact.WorkoutCatalogData
import app.braid.mobile.domain.artifact.artifactScreenOf
import app.braid.mobile.domain.artifact.markdownBodyOf
import app.braid.mobile.domain.markdown.summaryCardsFor
import app.braid.mobile.ui.agentfile.AgentFileSection
import app.braid.mobile.ui.artifactview.ArtifactViewContent

/**
 * O conteúdo de um artefato aberto, como o `ArtifactContent` do web: texto e roteador em markdown (sem o título repetido
 * na primeira linha), com os metadados da página ou do vídeo guardado (`view`) acima dele; o que é um registro (alimento, treino, sono, treino do relógio e tipo da pessoa) na tela que o
 * servidor mandou em `view`; skill e agente no arquivo do agente (`AgentFileSection`); o exercício do catálogo em
 * categoria e situação. É o mesmo componente do detalhe do artefato e do da tarefa.
 *
 * Notícias, resumo de e-mail e transcrição saem em fichas quando o texto tem títulos (`docs/summary-cards.md`); a
 * nota que é a transcrição de um vídeo da Leitura diária também. Com [embedded] (dentro da tarefa) as fichas são as
 * mesmas, sem ação preenchida.
 */
@Composable
fun ArtifactContent(
    artifact: Artifact,
    modifier: Modifier = Modifier,
    embedded: Boolean = false,
) {
    when (val data = artifact.data) {
        is TextData -> {
            val body = markdownBodyOf(artifact)
            if (body.isEmpty()) return
            val metadata = artifactScreenOf(artifact)
            if (metadata == null) {
                TextContent(artifact, body, modifier, fill = !embedded)
            } else {
                Column(modifier, verticalArrangement = Arrangement.spacedBy(20.dp)) {
                    ArtifactViewContent(metadata)
                    TextContent(artifact, body, Modifier, fill = !embedded)
                }
            }
        }
        is AgentFileData -> AgentFileSection(data, modifier)
        is WorkoutCatalogData ->
            Column(modifier) {
                FactRow("Categoria", data.category.label)
                FactRow("Situação", if (data.active) "Ativo" else "Inativo")
            }
        else -> artifactScreenOf(artifact)?.let { ArtifactViewContent(it, modifier) }
    }
}

/** O texto do artefato: em fichas, quando o tipo as tem e o texto tem títulos, ou corrido. */
@Composable
private fun TextContent(
    artifact: Artifact,
    body: String,
    modifier: Modifier,
    fill: Boolean,
) {
    val summary = remember(artifact.type, body) { summaryCardsFor(artifact.type, body) }
    if (summary != null) SummaryCardsView(summary, modifier, fill = fill) else MarkdownView(body, modifier)
}

/** Uma linha de fato: o rótulo à esquerda, o valor à direita. */
@Composable
fun FactRow(
    label: String,
    value: String,
) {
    Row(
        Modifier.fillMaxWidth().padding(vertical = 8.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 14.sp, lineHeight = 20.sp)
        Text(value, color = MaterialTheme.colorScheme.onBackground, fontSize = 14.sp, lineHeight = 20.sp, fontWeight = FontWeight.Medium)
    }
}
