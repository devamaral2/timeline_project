package app.braid.mobile.data.projects

import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.project.ProjectComputer
import app.braid.mobile.domain.project.ProjectSummary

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

fun ProjectSummaryDto.toDomain() =
    ProjectSummary(
        project = ProjectDto(id, name, personal, glyph, glyphChosen, hue, color).toDomain(),
        description = description,
        repository = repository,
        computers = computers.map { ProjectComputer(it.id, it.name) },
    )
