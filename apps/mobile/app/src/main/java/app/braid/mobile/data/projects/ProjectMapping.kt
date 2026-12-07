package app.braid.mobile.data.projects

import app.braid.mobile.domain.project.Project

fun ProjectDto.toDomain() = Project(id = id, name = name, personal = personal, glyph = chosenGlyph(glyph, glyphChosen), color = color)

/**
 * A API manda sempre o glifo em uso; no domínio, [Project.glyph] é só o que a pessoa escolheu, e o automático o app
 * ainda calcula pelo nome. Sem `glyphChosen` (servidor anterior), um glifo presente é um escolhido.
 */
internal fun chosenGlyph(
    glyph: String?,
    glyphChosen: Boolean?,
): String? = glyph.takeUnless { glyphChosen == false }
