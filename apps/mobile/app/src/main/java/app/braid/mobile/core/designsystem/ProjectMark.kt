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

data class ProjectGlyphOption(
    val id: String,
    val label: String,
)

data class ProjectColorOption(
    val id: String,
    val label: String,
    val hue: Int?,
)

val ProjectGlyphOptions =
    listOf(
        ProjectGlyphOption("knot", "Nó / entrelaçado"),
        ProjectGlyphOption("tile", "Janela dividida / tiling"),
        ProjectGlyphOption("diamond", "Núcleo / cristal"),
        ProjectGlyphOption("benzene", "Estrutura molecular"),
        ProjectGlyphOption("grid", "Grade / blocos"),
        ProjectGlyphOption("branch", "Bifurcação / rota"),
        ProjectGlyphOption("power", "Energia / máquina"),
        ProjectGlyphOption("hourglass", "Fluxo / tempo"),
        ProjectGlyphOption("house", "Casa / abrigo"),
        ProjectGlyphOption("wave", "Pulso / movimento"),
        ProjectGlyphOption("sun", "Dia / ciclo solar"),
        ProjectGlyphOption("currency", "Moeda / recurso"),
        ProjectGlyphOption("target", "Alvo / foco"),
        ProjectGlyphOption("cluster", "Quatro pontos / coleção"),
        ProjectGlyphOption("spark", "Faísca / estrela"),
        ProjectGlyphOption("flag", "Marco / destino"),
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

private val NamedProjectGlyphIds = ProjectGlyphOptions.map { it.id }.filter { it != PERSONAL_PROJECT_GLYPH_ID }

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

/** Os traços de cada um dos 16 glifos de projeto na grade de 16×16, iguais aos de `packages/theme/src/project-mark.ts`. */
internal fun projectGlyphParts(glyphId: String): List<SvgPart> =
    when (glyphId) {
        "knot" ->
            listOf(
                SvgPart("M5.8 5.8v4.4M10.2 5.8v4.4M5.8 5.8h4.4M5.8 10.2h4.4"),
                SvgPart(
                    "M5.8 5.8H4.1a1.6 1.6 0 1 1 1.7 -1.7V5.8Z" +
                        "M10.2 5.8h1.7a1.6 1.6 0 1 0 -1.7 -1.7V5.8Z" +
                        "M5.8 10.2H4.1a1.6 1.6 0 1 0 1.7 1.7v-1.7Z" +
                        "M10.2 10.2h1.7a1.6 1.6 0 1 1 -1.7 1.7v-1.7Z",
                ),
            )
        "tile" ->
            listOf(
                SvgPart("M4 2.5H12a1.5 1.5 0 0 1 1.5 1.5V12a1.5 1.5 0 0 1 -1.5 1.5H4a1.5 1.5 0 0 1 -1.5 -1.5V4a1.5 1.5 0 0 1 1.5 -1.5Z"),
                SvgPart("M7.2 2.5L7.2 13.5"),
                SvgPart("M7.2 8L13.5 8"),
            )
        "diamond" ->
            listOf(
                SvgPart("M8 2L14 8L8 14L2 8Z"),
                SvgPart("M8 5.6L10.4 8L8 10.4L5.6 8Z"),
            )
        "benzene" ->
            listOf(
                SvgPart("M8 2L13 4.9L13 11.1L8 14L3 11.1L3 4.9Z"),
                SvgPart("M8 4.4L11 6.1"),
                SvgPart("M11 9.9L8 11.6"),
                SvgPart("M5 6.1L5 9.9"),
            )
        "grid" ->
            listOf(
                SvgPart("M4 2.5H12a1.5 1.5 0 0 1 1.5 1.5V12a1.5 1.5 0 0 1 -1.5 1.5H4a1.5 1.5 0 0 1 -1.5 -1.5V4a1.5 1.5 0 0 1 1.5 -1.5Z"),
                SvgPart("M8 2.5L8 13.5"),
                SvgPart("M2.5 8L13.5 8"),
            )
        "branch" ->
            listOf(
                SvgPart("M2.5 5h3.2l4.2 6h3.6"),
                SvgPart("M9.9 5h3.6"),
            )
        "power" ->
            listOf(
                SvgPart("M8 2.2L8 7.5"),
                SvgPart("M4.6 4.4a5.2 5.2 0 1 0 6.8 0"),
            )
        "hourglass" ->
            listOf(
                SvgPart("M4 2.5L12 2.5"),
                SvgPart("M4 13.5L12 13.5"),
                SvgPart("M4.8 2.5v2.2L8 8l3.2 -3.3V2.5M4.8 13.5v-2.2L8 8l3.2 3.3v2.2"),
            )
        "house" ->
            listOf(
                SvgPart("M2.5 7.5L8 2.8l5.5 4.7"),
                SvgPart("M4.2 6.3v6.9h7.6V6.3"),
                SvgPart("M6.8 13.2V9.7h2.4v3.5"),
            )
        "wave" ->
            listOf(
                SvgPart("M2 8.2c1.4 -3.4 3.2 -3.4 4.4 0s3 3.4 4.4 0 2.2 -2.2 3.2 -0.2"),
            )
        "sun" ->
            listOf(
                SvgPart("M5.4 8a2.6 2.6 0 1 0 5.2 0a2.6 2.6 0 1 0 -5.2 0Z"),
                SvgPart("M8 2L8 3.4"),
                SvgPart("M8 12.6L8 14"),
                SvgPart("M2 8L3.4 8"),
                SvgPart("M12.6 8L14 8"),
                SvgPart("M3.8 3.8L4.8 4.8"),
                SvgPart("M11.2 11.2L12.2 12.2"),
                SvgPart("M12.2 3.8L11.2 4.8"),
                SvgPart("M4.8 11.2L3.8 12.2"),
            )
        "currency" ->
            listOf(
                SvgPart("M4.9 8a3.1 3.1 0 1 0 6.2 0a3.1 3.1 0 1 0 -6.2 0Z"),
                SvgPart("M3.4 3.4L5.6 5.6"),
                SvgPart("M12.6 3.4L10.4 5.6"),
                SvgPart("M3.4 12.6L5.6 10.4"),
                SvgPart("M12.6 12.6L10.4 10.4"),
            )
        "target" ->
            listOf(
                SvgPart("M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0Z"),
                SvgPart("M6 8a2 2 0 1 0 4 0a2 2 0 1 0 -4 0Z"),
            )
        "cluster" ->
            listOf(
                SvgPart("M8 2.2L9.6 3.8L8 5.4L6.4 3.8Z"),
                SvgPart("M8 10.6L9.6 12.2L8 13.8L6.4 12.2Z"),
                SvgPart("M3.8 6.4L5.4 8L3.8 9.6L2.2 8Z"),
                SvgPart("M12.2 6.4L13.8 8L12.2 9.6L10.6 8Z"),
            )
        "spark" ->
            listOf(
                SvgPart("M8 2L9.5 6.5L14 8L9.5 9.5L8 14L6.5 9.5L2 8L6.5 6.5Z"),
            )
        "flag" ->
            listOf(
                SvgPart("M4 2.5L4 13.8"),
                SvgPart("M4 3h8.4l-2 3l2 3H4"),
            )
        else -> error("Glifo desconhecido: $glyphId")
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
