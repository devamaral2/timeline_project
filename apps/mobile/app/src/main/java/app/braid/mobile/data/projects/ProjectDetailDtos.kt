package app.braid.mobile.data.projects

import app.braid.mobile.data.artifacts.ArtifactDto
import app.braid.mobile.data.artifacts.toDomain
import app.braid.mobile.data.tasks.TaskCardDto
import app.braid.mobile.data.tasks.toDomain
import app.braid.mobile.domain.project.AutomaticProjectMark
import app.braid.mobile.domain.project.ProjectComputer
import app.braid.mobile.domain.project.ProjectDetail
import app.braid.mobile.domain.project.ProjectInfo
import app.braid.mobile.domain.project.ProjectItems
import kotlinx.serialization.Serializable
import java.time.OffsetDateTime

/** `ProjectMarkDto` do `packages/contracts`: a marca que o projeto tem sem escolha da pessoa. */
@Serializable
data class AutomaticProjectMarkDto(
    val glyph: String,
    val hue: Int?,
)

/** `projectInfoSchema`: a resposta do `PATCH`. Os campos da marca têm os padrões do [ProjectDto]. */
@Serializable
data class ProjectInfoDto(
    val id: String,
    val name: String,
    val personal: Boolean,
    val glyph: String? = null,
    val glyphChosen: Boolean? = null,
    val hue: Int? = null,
    val color: String? = null,
    val automatic: AutomaticProjectMarkDto? = null,
    val description: String,
    val repository: String? = null,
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
    val hue: Int? = null,
    val color: String? = null,
    val automatic: AutomaticProjectMarkDto? = null,
    val description: String,
    val repository: String? = null,
    val computers: List<ProjectComputerDto> = emptyList(),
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
        project = ProjectDto(id, name, personal, glyph, glyphChosen, hue, color).toDomain(),
        automatic = automatic?.let { AutomaticProjectMark(it.glyph, it.hue) },
        description = description,
        repository = repository,
        createdAt = OffsetDateTime.parse(createdAt).toInstant(),
        updatedAt = OffsetDateTime.parse(updatedAt).toInstant(),
    )

fun ProjectDetailDto.toDomain() =
    ProjectDetail(
        info =
            ProjectInfoDto(id, name, personal, glyph, glyphChosen, hue, color, automatic, description, repository, createdAt, updatedAt)
                .toDomain(),
        computers = computers.map { ProjectComputer(it.id, it.name) },
        tasks = ProjectItems(tasks.items.map { it.toDomain() }, tasks.total),
        artifacts = ProjectItems(artifacts.items.map { it.toDomain() }, artifacts.total),
    )
