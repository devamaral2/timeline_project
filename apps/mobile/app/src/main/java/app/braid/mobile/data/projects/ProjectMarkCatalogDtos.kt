package app.braid.mobile.data.projects

import app.braid.mobile.domain.project.ProjectColorOption
import app.braid.mobile.domain.project.ProjectGlyph
import app.braid.mobile.domain.project.ProjectGlyphCategory
import app.braid.mobile.domain.project.ProjectMarkCatalog
import kotlinx.serialization.Serializable

/** `projectMarkCatalogSchema`: a resposta de `GET /api/projects/mark-catalog`, e a forma da cópia guardada. */
@Serializable
data class ProjectMarkCatalogDto(
    val version: String,
    val grid: Float,
    val strokeWidth: Float,
    val categories: List<ProjectGlyphCategoryDto>,
    val glyphs: List<ProjectGlyphDto>,
    val colors: List<ProjectColorDto>,
)

@Serializable
data class ProjectGlyphCategoryDto(
    val id: String,
    val label: String,
)

@Serializable
data class ProjectGlyphDto(
    val id: String,
    val label: String,
    val category: String,
    val paths: List<String>,
)

@Serializable
data class ProjectColorDto(
    val id: String,
    val label: String,
    val hue: Int?,
)

fun ProjectMarkCatalogDto.toDomain() =
    ProjectMarkCatalog(
        version = version,
        grid = grid,
        strokeWidth = strokeWidth,
        categories = categories.map { ProjectGlyphCategory(it.id, it.label) },
        glyphs = glyphs.map { ProjectGlyph(it.id, it.label, it.category, it.paths) },
        colors = colors.map { ProjectColorOption(it.id, it.label, it.hue) },
    )
