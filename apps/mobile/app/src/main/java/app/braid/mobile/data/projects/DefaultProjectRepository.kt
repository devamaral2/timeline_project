package app.braid.mobile.data.projects

import app.braid.mobile.data.http.HTTP_BAD_REQUEST
import app.braid.mobile.data.http.HTTP_CONFLICT
import app.braid.mobile.data.http.HTTP_FORBIDDEN
import app.braid.mobile.data.http.HTTP_NOT_FOUND
import app.braid.mobile.data.http.HTTP_UNAUTHORIZED
import app.braid.mobile.domain.project.InvalidProjectNameException
import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.project.ProjectDetail
import app.braid.mobile.domain.project.ProjectInfo
import app.braid.mobile.domain.project.ProjectNameTakenException
import app.braid.mobile.domain.project.ProjectNotFoundException
import app.braid.mobile.domain.project.ProjectRepository
import app.braid.mobile.domain.project.ProjectSummary
import app.braid.mobile.domain.project.ProjectsSessionExpiredException
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import retrofit2.HttpException
import javax.inject.Inject

class DefaultProjectRepository
    @Inject
    constructor(
        private val api: ProjectsApi,
    ) : ProjectRepository {
        override suspend fun list(): List<Project> = api.list().map { it.toDomain().project }

        override suspend fun summaries(): List<ProjectSummary> =
            try {
                api.list().map(ProjectSummaryDto::toDomain)
            } catch (failure: HttpException) {
                throw if (failure.code() == HTTP_UNAUTHORIZED) ProjectsSessionExpiredException(failure) else failure
            }

        override suspend fun create(
            name: String,
            description: String,
            repository: String?,
        ): Project =
            try {
                api
                    .create(
                        buildJsonObject {
                            put("name", name)
                            if (description.isNotEmpty()) put("description", description)
                            if (repository != null) put("repository", repository)
                        },
                    ).toDomain()
            } catch (failure: HttpException) {
                throw when (failure.code()) {
                    HTTP_CONFLICT -> ProjectNameTakenException(failure)
                    HTTP_BAD_REQUEST -> InvalidProjectNameException(failure)
                    HTTP_UNAUTHORIZED -> ProjectsSessionExpiredException(failure)
                    else -> failure
                }
            }

        override suspend fun detail(
            id: String,
            taskLimit: Int,
            artifactLimit: Int,
        ): ProjectDetail =
            try {
                api.detail(id, taskLimit, artifactLimit).toDomain()
            } catch (failure: HttpException) {
                if (failure.code() == HTTP_NOT_FOUND || failure.code() == HTTP_FORBIDDEN) throw ProjectNotFoundException(failure)
                throw failure
            }

        override suspend fun updateDescription(
            id: String,
            description: String,
        ): ProjectInfo = api.update(id, buildJsonObject { put("description", description) }).toDomain()

        override suspend fun updateRepository(
            id: String,
            repository: String?,
        ): ProjectInfo = api.update(id, buildJsonObject { put("repository", repository) }).toDomain()

        override suspend fun updateAppearance(
            id: String,
            glyph: String?,
            color: String?,
        ): ProjectInfo =
            api
                .update(
                    id,
                    buildJsonObject {
                        put("glyph", glyph)
                        put("color", color)
                    },
                ).toDomain()
    }
