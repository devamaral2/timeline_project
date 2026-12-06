package app.braid.mobile.core.designsystem

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.domain.project.Project

/*
 * A marca do projeto de `packages/theme/src/project-mark.ts`: o glifo em traço puro de 16×16 na cor do projeto, sem
 * caixa nem borda. O glifo e a cor vêm da escolha do usuário ou, quando ausentes, do nome (`wave` e neutro para o
 * `diario`; hash DJB2 e `hueForTag` para os demais). Conferida contra o fixture `project-marks` (`ProjectMarkTest`).
 */

internal const val PERSONAL_PROJECT_GLYPH_ID = "wave"

data class ProjectColorOption(
    val id: String,
    val label: String,
    val hue: Int?,
)

private val GlyphOptionsById = ProjectGlyphOptions.associateBy { it.id }

val ProjectColorOptions =
    listOf(
        ProjectColorOption("teal", "Verde-água", 185),
        ProjectColorOption("blue", "Azul", 245),
        ProjectColorOption("violet", "Violeta", 288),
        ProjectColorOption("rose", "Rosa", 345),
        ProjectColorOption("coral", "Coral", 22),
        ProjectColorOption("amber", "Âmbar", 77),
        ProjectColorOption("green", "Verde", 140),
        ProjectColorOption("neutral", "Neutro", null),
    )

private val ColorOptionsById = ProjectColorOptions.associateBy { it.id }

private const val GLYPH_HASH_SEED = 5381L
private const val GLYPH_HASH_MULTIPLIER = 33L
private const val UINT_MASK = 0xFFFFFFFFL

private fun glyphHash(name: String): Long {
    var hash = GLYPH_HASH_SEED
    for (unit in name) hash = (hash * GLYPH_HASH_MULTIPLIER + unit.code) and UINT_MASK
    return hash
}

/** O identificador do glifo do projeto: usa o escolhido se válido; senão `wave` no padrão e hash nos demais. */
fun projectGlyphId(project: Project): String {
    val custom = project.glyph
    if (custom != null && GlyphOptionsById.containsKey(custom)) return custom
    if (project.personal) return PERSONAL_PROJECT_GLYPH_ID
    val index = (glyphHash(project.name) % NamedProjectGlyphIds.size).toInt()
    return NamedProjectGlyphIds[index]
}

/** O matiz (0–359) da marca do projeto, ou nulo quando neutra. */
fun projectHueOf(project: Project): Int? {
    val custom = project.color?.let { ColorOptionsById[it] }
    if (custom != null) return custom.hue
    if (project.personal) return null
    return hueForTag(project.name)
}

/** Resumo curto da aparência atual do projeto nos detalhes. */
fun projectAppearanceSummary(project: Project): String {
    if (project.glyph == null && project.color == null) return "Automático"
    val glyphLabel = GlyphOptionsById[projectGlyphId(project)]?.label ?: projectGlyphId(project)
    val colorLabel = project.color?.let { ColorOptionsById[it]?.label ?: it } ?: "Cor automática"
    return "${if (project.glyph != null) glyphLabel else "Glifo automático"} · $colorLabel"
}

internal fun projectHueColor(
    hue: Int?,
    dark: Boolean,
    black: Boolean = false,
): Color {
    val isBlack = dark && black
    if (hue == null) {
        return when {
            isBlack -> BlackTokens.mutedForeground
            dark -> DarkTokens.mutedForeground
            else -> LightTokens.mutedForeground
        }
    }
    val rgb =
        oklchRgb(
            hue.toDouble(),
            if (dark) DarkTokens.tagLightness else LightTokens.tagLightness,
            if (dark) DarkTokens.tagChroma else LightTokens.tagChroma,
        )
    return Color(0xFF000000.toInt() or rgb)
}

/** A cor da linha do glifo de [project] no tema escuro ([dark]) ou claro; [black] é o Preto, com cinza próprio. */
internal fun projectMarkColor(
    project: Project,
    dark: Boolean,
    black: Boolean = false,
): Color = projectHueColor(projectHueOf(project), dark, black)

/** A cor da amostra predefinida no seletor de cores. */
internal fun projectColorOptionColor(
    option: ProjectColorOption,
    dark: Boolean,
    black: Boolean = false,
): Color = projectHueColor(option.hue, dark, black)

/** O tamanho do glifo de projeto, alinhado ao ícone de status de agente a 16 dp (`AgentStatusIcon`). */
private val MarkSize = 16.dp
private const val MARK_GRID = 16f
private const val MARK_STROKE_WIDTH = 1.4f

/**
 * A marca do projeto. [labelled] serve à marca sozinha, sem o nome ao lado: ela passa a ter o nome do projeto como
 * descrição para o leitor de tela; ao lado do nome, é decorativa.
 */
@Composable
fun ProjectMark(
    project: Project,
    modifier: Modifier = Modifier,
    labelled: Boolean = false,
    size: Dp = MarkSize,
) {
    val color = projectMarkColor(project, LocalBraidDarkTheme.current, LocalBraidBlackTheme.current)
    val parts = projectGlyphParts(projectGlyphId(project))
    SvgIcon(
        parts = parts,
        modifier =
            modifier.then(
                if (labelled) Modifier.semantics { contentDescription = project.name } else Modifier.clearAndSetSemantics {},
            ),
        size = size,
        color = color,
        strokeWidth = MARK_STROKE_WIDTH,
        grid = MARK_GRID,
    )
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
