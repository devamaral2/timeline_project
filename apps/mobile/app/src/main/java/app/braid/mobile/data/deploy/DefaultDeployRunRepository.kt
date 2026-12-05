package app.braid.mobile.data.deploy

import app.braid.mobile.data.http.HTTP_FORBIDDEN
import app.braid.mobile.data.http.HTTP_NOT_FOUND
import app.braid.mobile.domain.deploy.DeployLogRead
import app.braid.mobile.domain.deploy.DeployRun
import app.braid.mobile.domain.deploy.DeployRunNotFoundException
import app.braid.mobile.domain.deploy.DeployRunRepository
import retrofit2.HttpException
import javax.inject.Inject

class DefaultDeployRunRepository
    @Inject
    constructor(
        private val api: DeployRunApi,
    ) : DeployRunRepository {
        override suspend fun run(taskId: String): DeployRun = readOrMissing { api.run(taskId).toDomain() }

        override suspend fun log(
            taskId: String,
            stepId: String,
            offset: Long,
        ): DeployLogRead = readOrMissing { api.log(taskId, stepId, offset).toDomain() }

        // A tarefa de outro usuário responde 403 e a que não é de deploy 404: a tela diz só que não há execução.
        private suspend fun <T> readOrMissing(read: suspend () -> T): T =
            try {
                read()
            } catch (failure: HttpException) {
                if (failure.code() == HTTP_NOT_FOUND || failure.code() == HTTP_FORBIDDEN) throw DeployRunNotFoundException(failure)
                throw failure
            }
    }
