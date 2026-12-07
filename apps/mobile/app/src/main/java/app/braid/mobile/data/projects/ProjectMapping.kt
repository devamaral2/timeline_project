package app.braid.mobile.data.projects

import app.braid.mobile.domain.project.Project

fun ProjectDto.toDomain() =
    Project(
        id = id,
        name = name,
        personal = personal,
        glyph = glyph,
        // Sem o campo, o glifo presente é o escolhido: salvar a cor não pode apagá-lo.
        glyphChosen = glyphChosen ?: (glyph != null),
        hue = hue,
        color = color,
    )
