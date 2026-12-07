package app.braid.mobile.data.projects

import app.braid.mobile.data.artifacts.ArtifactDto
import app.braid.mobile.data.artifacts.toDomain
import app.braid.mobile.data.tasks.TaskCardDto
import app.braid.mobile.data.tasks.toDomain
import app.braid.mobile.domain.project.ProjectDetail
import app.braid.mobile.domain.project.ProjectInfo
import app.braid.mobile.domain.project.ProjectItems
import kotlinx.serialization.Serializable
import java.time.OffsetDateTime

/** `projectInfoSchema`: a resposta do `PATCH`. */
@Serializable
data class ProjectInfoDto(
    val id: String,
    val name: String,
    val personal: Boolean,
    val glyph: String? = null,
    val glyphChosen: Boolean? = null,
    val color: String? = null,
    val description: String,
    val createdAt: String,
    val updatedAt: String,
)

/** `projectDetailSchema`: o projeto, o começo de cada lista e quantos são ao todo. */
@Serializable
data class ProjectDetailDto(
    val id: String,
    val name: String,
    val personal: Boolean,
    val glyph: String? = null,
    val glyphChosen: Boolean? = null,
    val color: String? = null,
    val description: String,
    val createdAt: String,
    val updatedAt: String,
    val tasks: ProjectTasksDto,
    val artifacts: ProjectArtifactsDto,
)

@Serializable
data class ProjectTasksDto(
    val items: List<TaskCardDto>,
    val total: Int,
)

@Serializable
data class ProjectArtifactsDto(
    val items: List<ArtifactDto>,
    val total: Int,
)

fun ProjectInfoDto.toDomain() =
    ProjectInfo(
        project = ProjectDto(id, name, personal, glyph, glyphChosen, color).toDomain(),
        description = description,
        createdAt = OffsetDateTime.parse(createdAt).toInstant(),
        updatedAt = OffsetDateTime.parse(updatedAt).toInstant(),
    )

fun ProjectDetailDto.toDomain() =
    ProjectDetail(
        info = ProjectInfoDto(id, name, personal, glyph, glyphChosen, color, description, createdAt, updatedAt).toDomain(),
        tasks = ProjectItems(tasks.items.map { it.toDomain() }, tasks.total),
        artifacts = ProjectItems(artifacts.items.map { it.toDomain() }, artifacts.total),
    )
