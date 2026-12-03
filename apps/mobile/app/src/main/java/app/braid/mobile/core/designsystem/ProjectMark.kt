package app.braid.mobile.core.designsystem

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.braid.mobile.domain.project.Project
import java.util.Locale

/*
 * A marca do projeto de `packages/theme/src/project-mark.ts`: as iniciais sobre a cor dele. O matiz vem do nome pela
 * função das tags (`hueForTag`), com a luminosidade e o croma das tags do tema; o texto usa a cor do fundo da tela.
 * `diario` é neutro. Conferida contra o fixture `project-marks` (`ProjectMarkTest`).
 */

/** Espaço (inclusive o Unicode do JS) e os separadores de palavra do nome do projeto. */
private val WordSeparators = Regex("[\\s\\p{Z}\\uFEFF_\\-./]+")

/** A passagem de minúscula para maiúscula (`timelineProject`) também separa palavras. */
private val CaseBoundary = Regex("(?<=\\p{Ll})(?=\\p{Lu})")

private fun wordsOf(name: String): List<String> = name.replace(CaseBoundary, " ").split(WordSeparators).filter { it.isNotEmpty() }

/** O primeiro ponto de código de [text]; um emoji vale um, como o `Array.from` do web. */
private fun firstCodePoint(text: String): String = text.substring(0, Character.charCount(text.codePointAt(0)))

/**
 * As iniciais da marca, em maiúsculas: a inicial das duas primeiras palavras ou, com uma só, a inicial dela.
 * `timeline_project` dá "TP", `agent-skills` dá "AS" e `diario` dá "D".
 */
fun projectInitials(name: String): String = wordsOf(name).take(2).joinToString("") { firstCodePoint(it) }.uppercase(Locale.ROOT)

/** As cores da marca. */
class ProjectMarkColors(
    val background: Color,
    val text: Color,
)

/** As cores da marca de [project] no tema escuro ([dark]) ou claro; [black] é o Preto, que tem fundo e cinza próprios. */
internal fun projectMarkColors(
    project: Project,
    dark: Boolean,
    black: Boolean = false,
): ProjectMarkColors {
    val isBlack = dark && black
    val background =
        when {
            isBlack -> BlackTokens.background
            dark -> DarkTokens.background
            else -> LightTokens.background
        }
    if (project.personal) {
        val gray =
            when {
                isBlack -> BlackTokens.mutedForeground
                dark -> DarkTokens.mutedForeground
                else -> LightTokens.mutedForeground
            }
        return ProjectMarkColors(gray, background)
    }
    val rgb =
        tagRgb(
            project.name,
            if (dark) DarkTokens.tagLightness else LightTokens.tagLightness,
            if (dark) DarkTokens.tagChroma else LightTokens.tagChroma,
        )
    return ProjectMarkColors(Color(0xFF000000.toInt() or rgb), background)
}

/** O tamanho e o canto de fora do ícone de status de agente a 16 dp (`AgentStatusIcon`). */
private val MarkSize = 16.dp
private val MarkShape = RoundedCornerShape(4.6.dp)

/** A letra é parte do desenho do quadrado, de lado fixo: em dp, não cresce com a fonte do sistema. */
private val MarkFontSize = 10.dp

/**
 * A marca do projeto. [labelled] serve à marca sozinha, sem o nome ao lado: ela passa a ter o nome do projeto como
 * descrição para o leitor de tela; ao lado do nome, é decorativa.
 */
@Composable
fun ProjectMark(
    project: Project,
    modifier: Modifier = Modifier,
    labelled: Boolean = false,
) {
    val colors = projectMarkColors(project, LocalBraidDarkTheme.current, LocalBraidBlackTheme.current)
    val fontSize = with(LocalDensity.current) { MarkFontSize.toSp() }
    Box(
        modifier
            .size(MarkSize)
            .background(colors.background, MarkShape)
            .then(if (labelled) Modifier.semantics { contentDescription = project.name } else Modifier.clearAndSetSemantics {}),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = projectInitials(project.name),
            color = colors.text,
            fontFamily = BraidMonoFont,
            fontSize = fontSize,
            lineHeight = fontSize,
            // Corta a sobra da fonte igual em cima e embaixo, como o `line-height` do CSS. O padrão (proporcional)
            // corta mais em cima e deixava a letra quase 1 dp acima do centro.
            style =
                LocalTextStyle.current.copy(
                    lineHeightStyle = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.None),
                ),
            fontWeight = FontWeight.SemiBold,
            letterSpacing = 0.02.em,
            maxLines = 1,
        )
    }
}

/**
 * A linha do projeto: o nome em mono e a marca à direita, nos detalhes da tarefa. Com [markFirst] (a folha de escolha
 * do formulário, alinhada à esquerda) a marca abre a linha. A linha das listas de tarefas só leva a marca.
 */
@Composable
fun ProjectLine(
    project: Project,
    modifier: Modifier = Modifier,
    markFirst: Boolean = false,
) {
    Row(
        modifier.defaultMinSize(minHeight = 18.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (markFirst) ProjectMark(project)
        Text(
            text = project.name,
            // O nome longo encolhe e deixa a marca inteira.
            modifier = Modifier.weight(1f, fill = false),
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            fontFamily = BraidMonoFont,
            fontSize = 12.sp,
            lineHeight = 16.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        if (!markFirst) ProjectMark(project)
    }
}
