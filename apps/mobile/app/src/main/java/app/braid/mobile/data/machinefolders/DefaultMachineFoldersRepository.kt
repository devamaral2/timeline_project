package app.braid.mobile.data.machinefolders

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.http.HTTP_UNAUTHORIZED
import app.braid.mobile.data.projects.toDomain
import app.braid.mobile.domain.machinefolders.FolderRefusedException
import app.braid.mobile.domain.machinefolders.FoldersSessionExpiredException
import app.braid.mobile.domain.machinefolders.MachineFolders
import app.braid.mobile.domain.machinefolders.MachineFoldersRepository
import app.braid.mobile.domain.project.Project
import kotlinx.serialization.Serializable
import retrofit2.HttpException
import javax.inject.Inject

@Serializable
private data class FolderRefusalDto(
    val code: String? = null,
)

/** O `code` que a API mandou com a recusa (`MACHINE_FOLDER_ERROR_CODES`). O corpo é lido uma vez só. */
private fun refusalCode(failure: HttpException): String? =
    runCatching {
        BraidJson.decodeFromString(FolderRefusalDto.serializer(), checkNotNull(failure.response()?.errorBody()).string()).code
    }.getOrNull()

class DefaultMachineFoldersRepository
    @Inject
    constructor(
        private val api: MachineFoldersApi,
    ) : MachineFoldersRepository {
        override suspend fun folders(
            machineId: String,
            path: String,
        ): MachineFolders = translated { api.folders(machineId, MachineFoldersBodyDto(path)).toDomain() }

        override suspend fun open(
            machineId: String,
            path: String,
            projectId: String,
            replace: Boolean,
        ): Project = translated { api.open(machineId, OpenMachineFolderBodyDto(path, projectId, replace.takeIf { it })).project.toDomain() }

        /** Um 401 que a renovação não resolveu é a sessão que acabou; qualquer outra recusa leva o status e o `code`. */
        private suspend fun <T> translated(block: suspend () -> T): T =
            try {
                block()
            } catch (failure: HttpException) {
                if (failure.code() == HTTP_UNAUTHORIZED) throw FoldersSessionExpiredException(failure)
                throw FolderRefusedException(failure.code(), refusalCode(failure), failure)
            }
    }
