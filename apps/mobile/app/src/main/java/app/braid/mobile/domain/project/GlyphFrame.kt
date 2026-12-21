package app.braid.mobile.domain.project

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

/*
 * O enquadramento do glifo de projeto ("G1 · Ajuste fino"), o `glyph-frame.ts` do web linha a linha: cada glifo é
 * centrado pela própria caixa e ampliado até o lado maior ocupar 12,6 de 16, com o traço fixo na tela (1,5 dp a 14, 1,6
 * a 16, 2 a 24). Os limites do `Path` do Android incluem pontos de controle, então a caixa é calculada aqui.
 */

/** Quanto da caixa o lado maior do desenho ocupa. */
private const val GLYPH_SHARE = 12.6 / 16

/** O canto ([minX], [minY]) e o lado da caixa quadrada, em unidades da grade, e o traço nelas. */
data class GlyphFrame(
    val minX: Double,
    val minY: Double,
    val side: Double,
    val strokeWidth: Double,
)

data class GlyphBounds(
    val minX: Double,
    val minY: Double,
    val maxX: Double,
    val maxY: Double,
)

/** A espessura do traço na tela de um glifo desenhado com [size] de lado. */
fun glyphStroke(size: Double): Double = 0.8 + 0.05 * size

fun glyphFrame(
    paths: List<String>,
    size: Double,
    grid: Double,
): GlyphFrame {
    val bounds = pathBounds(paths)
    val larger = if (bounds == null) 0.0 else max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY)
    val side = if (larger > 0) larger / GLYPH_SHARE else grid
    val centerX = if (bounds != null && larger > 0) (bounds.minX + bounds.maxX) / 2 else grid / 2
    val centerY = if (bounds != null && larger > 0) (bounds.minY + bounds.maxY) / 2 else grid / 2
    return GlyphFrame(centerX - side / 2, centerY - side / 2, side, glyphStroke(size) * side / size)
}

private class BoundsBuilder {
    private var minX = Double.POSITIVE_INFINITY
    private var minY = Double.POSITIVE_INFINITY
    private var maxX = Double.NEGATIVE_INFINITY
    private var maxY = Double.NEGATIVE_INFINITY

    fun include(
        x: Double,
        y: Double,
    ) {
        minX = min(minX, x)
        minY = min(minY, y)
        maxX = max(maxX, x)
        maxY = max(maxY, y)
    }

    fun build(): GlyphBounds? = if (minX.isFinite() && minY.isFinite()) GlyphBounds(minX, minY, maxX, maxY) else null
}

private val NUMBER = Regex("[+-]?(?:\\d*\\.\\d+|\\d+\\.?)(?:[eE][+-]?\\d+)?")

/** Lê um `d` de SVG, número a número: as bandeiras do arco podem vir grudadas ("0 011 1"). */
private class PathReader(
    private val d: String,
) {
    private var at = 0

    private fun skip() {
        while (at < d.length && d[at] in " ,\n\t\r") at += 1
    }

    fun command(): Char? {
        skip()
        val letter = d.getOrNull(at) ?: return null
        if (!letter.isLetter()) return null
        at += 1
        return letter
    }

    fun hasNumber(): Boolean {
        skip()
        val next = d.getOrNull(at) ?: return false
        return next.isDigit() || next in ".+-"
    }

    fun number(): Double {
        skip()
        val match = NUMBER.matchAt(d, at) ?: return Double.NaN
        at += match.value.length
        return match.value.toDouble()
    }

    fun flag(): Boolean {
        skip()
        val value = d.getOrNull(at) == '1'
        at += 1
        return value
    }
}

/** A caixa exata dos traços (sem a espessura), com os extremos de curvas e arcos; nula sem nenhum traço. */
fun pathBounds(paths: List<String>): GlyphBounds? {
    val bounds = BoundsBuilder()
    paths.forEach { includePath(it, bounds) }
    return bounds.build()
}

private fun includePath(
    d: String,
    bounds: BoundsBuilder,
) {
    val reader = PathReader(d)
    var x = 0.0
    var y = 0.0
    var startX = 0.0
    var startY = 0.0
    // O segundo ponto de controle da curva anterior, para `S` e `T` espelharem.
    var cubic: Pair<Double, Double>? = null
    var quadratic: Pair<Double, Double>? = null

    while (true) {
        val letter = reader.command() ?: break
        val type = letter.uppercaseChar()
        if (type == 'Z') {
            bounds.include(x, y)
            bounds.include(startX, startY)
            x = startX
            y = startY
            cubic = null
            quadratic = null
            continue
        }
        val relative = letter != type
        var first = true
        while (reader.hasNumber()) {
            val baseX = if (relative) x else 0.0
            val baseY = if (relative) y else 0.0
            var nextCubic: Pair<Double, Double>? = null
            var nextQuadratic: Pair<Double, Double>? = null
            var endX = x
            var endY = y
            when (type) {
                'H' -> endX = baseX + reader.number()
                'V' -> endY = baseY + reader.number()
                'M', 'L' -> {
                    endX = baseX + reader.number()
                    endY = baseY + reader.number()
                }
                'C', 'S' -> {
                    val x1 = if (type == 'C') baseX + reader.number() else cubic?.let { 2 * x - it.first } ?: x
                    val y1 = if (type == 'C') baseY + reader.number() else cubic?.let { 2 * y - it.second } ?: y
                    val x2 = baseX + reader.number()
                    val y2 = baseY + reader.number()
                    endX = baseX + reader.number()
                    endY = baseY + reader.number()
                    includeCubic(doubleArrayOf(x, y, x1, y1, x2, y2, endX, endY), bounds)
                    nextCubic = x2 to y2
                }
                'Q', 'T' -> {
                    val x1 = if (type == 'Q') baseX + reader.number() else quadratic?.let { 2 * x - it.first } ?: x
                    val y1 = if (type == 'Q') baseY + reader.number() else quadratic?.let { 2 * y - it.second } ?: y
                    endX = baseX + reader.number()
                    endY = baseY + reader.number()
                    // A quadrática é a cúbica com os controles a dois terços do caminho até o dela.
                    includeCubic(
                        doubleArrayOf(
                            x,
                            y,
                            x + 2 * (x1 - x) / 3,
                            y + 2 * (y1 - y) / 3,
                            endX + 2 * (x1 - endX) / 3,
                            endY + 2 * (y1 - endY) / 3,
                            endX,
                            endY,
                        ),
                        bounds,
                    )
                    nextQuadratic = x1 to y1
                }
                'A' -> {
                    val rx = reader.number()
                    val ry = reader.number()
                    val rotation = reader.number()
                    val large = reader.flag()
                    val sweep = reader.flag()
                    endX = baseX + reader.number()
                    endY = baseY + reader.number()
                    includeArc(Arc(x, y, rx, ry, rotation, large, sweep, endX, endY), bounds)
                }
                else -> return
            }
            if (type == 'M' && first) {
                startX = endX
                startY = endY
            } else {
                bounds.include(x, y)
                bounds.include(endX, endY)
            }
            first = false
            x = endX
            y = endY
            cubic = nextCubic
            quadratic = nextQuadratic
        }
    }
}

private fun cubicAt(
    p0: Double,
    p1: Double,
    p2: Double,
    p3: Double,
    t: Double,
): Double {
    val u = 1 - t
    return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3
}

/** Onde a derivada de um eixo da cúbica zera, dentro de (0, 1). */
private fun cubicTurns(
    p0: Double,
    p1: Double,
    p2: Double,
    p3: Double,
): List<Double> {
    val a = -p0 + 3 * p1 - 3 * p2 + p3
    val b = 2 * (p0 - 2 * p1 + p2)
    val c = p1 - p0
    var roots = emptyList<Double>()
    if (abs(a) < 1e-9) {
        if (abs(b) > 1e-9) roots = listOf(-c / b)
    } else {
        val delta = b * b - 4 * a * c
        if (delta >= 0) roots = listOf((-b + sqrt(delta)) / (2 * a), (-b - sqrt(delta)) / (2 * a))
    }
    return roots.filter { it > 0 && it < 1 }
}

private fun includeCubic(
    curve: DoubleArray,
    bounds: BoundsBuilder,
) {
    val (x0, y0, x1, y1, x2) = curve
    val y2 = curve[5]
    val x3 = curve[6]
    val y3 = curve[7]
    for (t in cubicTurns(x0, x1, x2, x3) + cubicTurns(y0, y1, y2, y3)) {
        bounds.include(cubicAt(x0, x1, x2, x3, t), cubicAt(y0, y1, y2, y3, t))
    }
}

private data class Arc(
    val fromX: Double,
    val fromY: Double,
    val rx: Double,
    val ry: Double,
    val rotation: Double,
    val large: Boolean,
    val sweep: Boolean,
    val toX: Double,
    val toY: Double,
)

/** Os extremos do arco elíptico: o centro sai das pontas, como manda o apêndice do SVG (F.6.5). */
private fun includeArc(
    arc: Arc,
    bounds: BoundsBuilder,
) {
    var rx = abs(arc.rx)
    var ry = abs(arc.ry)
    if (rx == 0.0 || ry == 0.0 || (arc.fromX == arc.toX && arc.fromY == arc.toY)) return
    val phi = arc.rotation * PI / 180
    val cos = cos(phi)
    val sin = sin(phi)
    val halfX = (arc.fromX - arc.toX) / 2
    val halfY = (arc.fromY - arc.toY) / 2
    val px = cos * halfX + sin * halfY
    val py = -sin * halfX + cos * halfY
    val scale = sqrt(px * px / (rx * rx) + py * py / (ry * ry))
    if (scale > 1) {
        rx *= scale
        ry *= scale
    }
    val numerator = rx * rx * ry * ry - rx * rx * py * py - ry * ry * px * px
    val denominator = rx * rx * py * py + ry * ry * px * px
    val factor = (if (arc.large == arc.sweep) -1 else 1) * sqrt(max(0.0, numerator / denominator))
    val cx = factor * rx * py / ry
    val cy = -factor * ry * px / rx
    val centerX = cos * cx - sin * cy + (arc.fromX + arc.toX) / 2
    val centerY = sin * cx + cos * cy + (arc.fromY + arc.toY) / 2
    val start = atan2((py - cy) / ry, (px - cx) / rx)
    val end = atan2((-py - cy) / ry, (-px - cx) / rx)
    val full = 2 * PI
    var turn = ((end - start) % full + full) % full
    if (!arc.sweep) turn -= full
    val horizontal = atan2(-ry * sin, rx * cos)
    val vertical = atan2(ry * cos, rx * sin)
    for (angle in listOf(horizontal, horizontal + PI, vertical, vertical + PI)) {
        val along = if (arc.sweep) angle - start else start - angle
        if ((along % full + full) % full > abs(turn)) continue
        bounds.include(
            centerX + rx * cos(angle) * cos - ry * sin(angle) * sin,
            centerY + rx * cos(angle) * sin + ry * sin(angle) * cos,
        )
    }
}
