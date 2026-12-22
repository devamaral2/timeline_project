package app.braid.mobile.core.designsystem

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.size
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.project.ProjectMarkCatalog
import app.braid.mobile.domain.project.glyphFrame

/*
 * A marca do projeto (ADR 0034): o glifo em traço puro na cor do projeto, sem caixa nem borda. O servidor manda o id do
 * glifo e o matiz em cada projeto, e os traços no catálogo; aqui só se desenha. O tom (luminosidade, croma e o cinza do
 * neutro) é do tema.
 */

/** O catálogo à mão de quem desenha marcas, e o aviso de um glifo que ele não tem. */
class ProjectMarkSource(
    val catalog: ProjectMarkCatalog? = null,
    val onUnknownGlyph: (String) -> Unit = {},
)

val LocalProjectMarks = compositionLocalOf { ProjectMarkSource() }

/** Os traços de uma marca, a caixa que os enquadra ([side] é o lado do quadro), a espessura nela e a cor no tema. */
internal data class ProjectMarkDrawing(
    val parts: List<SvgPart>,
    val color: Color,
    val side: Float,
    val strokeWidth: Float,
    val origin: Offset,
)

/** O `GlyphFrame` em unidades do `SvgIcon`: o lado do quadro, o traço e o canto da caixa. */
private data class FramedGlyph(
    val side: Float,
    val strokeWidth: Float,
    val origin: Offset,
)

private fun framedGlyph(
    paths: List<String>,
    size: Dp,
    grid: Float,
): FramedGlyph {
    val frame = glyphFrame(paths, size.value.toDouble(), grid.toDouble())
    return FramedGlyph(
        side = frame.side.toFloat(),
        strokeWidth = frame.strokeWidth.toFloat(),
        origin = Offset(frame.minX.toFloat(), frame.minY.toFloat()),
    )
}

/** Nulo quando não há o que desenhar: sem catálogo, glifo que ele não conhece ou projeto ainda não salvo. */
internal fun projectMarkDrawing(
    project: Project,
    catalog: ProjectMarkCatalog?,
    dark: Boolean,
    black: Boolean = false,
    size: Dp = MarkSize,
): ProjectMarkDrawing? {
    val glyph = catalog?.glyph(project.glyph) ?: return null
    val framed = framedGlyph(glyph.paths, size, catalog.grid.toFloat())
    return ProjectMarkDrawing(
        parts = glyph.paths.map { SvgPart(it) },
        color = projectMarkColor(project, dark, black),
        side = framed.side,
        strokeWidth = framed.strokeWidth,
        origin = framed.origin,
    )
}

/** Um glifo do catálogo desenhado (`GlyphDrawing` do web): centrado e no mesmo tamanho dos outros. */
@Composable
fun ProjectGlyphIcon(
    paths: List<String>,
    grid: Float,
    size: Dp,
    color: Color,
    modifier: Modifier = Modifier,
) {
    val parts = remember(paths) { paths.map { SvgPart(it) } }
    val framed = remember(paths, size, grid) { framedGlyph(paths, size, grid) }
    SvgIcon(
        parts = parts,
        modifier = modifier,
        size = size,
        color = color,
        strokeWidth = framed.strokeWidth,
        grid = framed.side,
        origin = framed.origin,
    )
}

/** A cor de um matiz no tema escuro ([dark]) ou claro; [black] é o Preto. Sem matiz, o cinza neutro de cada um. */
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

/** A cor da linha do glifo de [project] no tema. */
internal fun projectMarkColor(
    project: Project,
    dark: Boolean,
    black: Boolean = false,
): Color = projectHueColor(project.hue, dark, black)

/** O tamanho do glifo de projeto, alinhado ao ícone de status de agente a 16 dp (`AgentStatusIcon`). */
private val MarkSize = 16.dp

/**
 * A marca do projeto. [labelled] serve à marca sozinha, sem o nome ao lado: ela passa a ter o nome do projeto como
 * descrição para o leitor de tela; ao lado do nome, é decorativa. Sem desenho, o lugar dela fica guardado e vazio.
 */
@Composable
fun ProjectMark(
    project: Project,
    modifier: Modifier = Modifier,
    labelled: Boolean = false,
    size: Dp = MarkSize,
) {
    val marks = LocalProjectMarks.current
    val glyph = project.glyph
    if (glyph != null && marks.catalog?.glyph(glyph) == null) {
        LaunchedEffect(glyph) { marks.onUnknownGlyph(glyph) }
    }
    val dark = LocalBraidDarkTheme.current
    val drawing = projectMarkDrawing(project, marks.catalog, dark, LocalBraidBlackTheme.current, size)
    val described =
        modifier.then(
            if (labelled) Modifier.semantics { contentDescription = project.name } else Modifier.clearAndSetSemantics {},
        )
    if (drawing == null) {
        Spacer(described.size(size))
        return
    }
    SvgIcon(
        parts = drawing.parts,
        modifier = described,
        size = size,
        color = drawing.color,
        strokeWidth = drawing.strokeWidth,
        grid = drawing.side,
        origin = drawing.origin,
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
