package app.braid.mobile.data.machines

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.http.HTTP_CONFLICT
import app.braid.mobile.data.http.HTTP_NOT_FOUND
import app.braid.mobile.data.http.HTTP_UNAUTHORIZED
import app.braid.mobile.data.http.translatingStartFailures
import app.braid.mobile.domain.machines.Machine
import app.braid.mobile.domain.machines.MachineList
import app.braid.mobile.domain.machines.MachineNotFoundException
import app.braid.mobile.domain.machines.MachineTurnAccepted
import app.braid.mobile.domain.machines.MachineTurnTexts
import app.braid.mobile.domain.machines.MachinesRepository
import app.braid.mobile.domain.machines.MachinesSessionExpiredException
import app.braid.mobile.domain.machines.ModelDoesNotFitException
import app.braid.mobile.domain.machines.ModelLimitReachedException
import app.braid.mobile.domain.machines.ModelNotOnMachineException
import app.braid.mobile.domain.machines.ModelRequestAction
import app.braid.mobile.domain.machines.OllamaModel
import app.braid.mobile.domain.machines.OllamaRefusedException
import app.braid.mobile.domain.machines.OllamaTags
import app.braid.mobile.domain.request.RequestStarted
import kotlinx.serialization.Serializable
import retrofit2.HttpException
import javax.inject.Inject

/** Os `code` que a API manda com a recusa de baixar o que não cabe e a de a lista já estar cheia (`MACHINE_ERROR_CODES`). */
private const val MODEL_DOES_NOT_FIT = "model_does_not_fit"
private const val MODEL_LIMIT_REACHED = "model_limit_reached"

/** Os `code` das recusas do Ollama (`OLLAMA_ERROR_CODES`), na busca e no pedido de baixar. */
private val OLLAMA_CODES = setOf("ollama_unavailable", "ollama_model_not_found", "ollama_model_not_supported")

@Serializable
private data class RefusalDto(
    val code: String? = null,
)

private fun refusalCode(failure: HttpException): String? =
    runCatching {
        BraidJson.decodeFromString(RefusalDto.serializer(), checkNotNull(failure.response()?.errorBody()).string()).code
    }.getOrNull()

class DefaultMachinesRepository
    @Inject
    constructor(
        private val api: MachinesApi,
        private val started: RequestStarted = RequestStarted(),
    ) : MachinesRepository {
        override suspend fun list(): MachineList = translated { api.list().toDomain() }

        override suspend fun sendTurn(
            machineId: String,
            id: String,
            modelId: String,
            message: String,
            sessionId: String?,
            allowSensitive: Boolean,
        ): MachineTurnAccepted =
            translatingStartFailures(MachineTurnTexts::refusal) {
                api.sendTurn(machineId, MachineTurnBodyDto(id, modelId, message, sessionId, allowSensitive.takeIf { it })).let {
                    MachineTurnAccepted(it.requestId, it.turnId, it.created)
                }
            }.also { started.notifyStarted() }

        override suspend fun remove(id: String) = translated { api.remove(id) }

        override suspend fun requestModel(
            machineId: String,
            modelId: String,
            action: ModelRequestAction,
        ): Machine =
            try {
                api.requestModel(machineId, modelId, ModelRequestBodyDto(action.code)).machine.toDomain()
            } catch (failure: HttpException) {
                throw requestRefusal(failure)
            }

        override suspend fun searchOllama(query: String): List<OllamaModel> = ollamaRead { api.searchOllama(query).toDomain() }

        override suspend fun ollamaTags(name: String): OllamaTags = ollamaRead { api.ollamaTags(name).toDomain() }

        /**
         * O corpo da recusa só se lê uma vez. O 404 é do computador que saiu da lista ou do modelo que ele já não relata (nos dois a
         * lista de agora é a que vale) e, com `ollama_model_not_found`, do modelo que o Ollama não tem mais.
         */
        private fun requestRefusal(failure: HttpException): Exception {
            val code = refusalCode(failure)
            return when {
                failure.code() == HTTP_UNAUTHORIZED -> MachinesSessionExpiredException(failure)
                code in OLLAMA_CODES -> OllamaRefusedException(checkNotNull(code), failure)
                code == MODEL_LIMIT_REACHED -> ModelLimitReachedException(failure)
                failure.code() == HTTP_CONFLICT && code == MODEL_DOES_NOT_FIT -> ModelDoesNotFitException(failure)
                failure.code() == HTTP_NOT_FOUND -> ModelNotOnMachineException(failure)
                else -> failure
            }
        }

        /** Uma falha do Ollama sobe com o `code` dela; qualquer outra (rede, 400) segue como veio. */
        private suspend fun <T> ollamaRead(block: suspend () -> T): T =
            try {
                block()
            } catch (failure: HttpException) {
                val code = refusalCode(failure)
                throw when {
                    failure.code() == HTTP_UNAUTHORIZED -> MachinesSessionExpiredException(failure)
                    code in OLLAMA_CODES -> OllamaRefusedException(checkNotNull(code), failure)
                    else -> failure
                }
            }

        /** Um 401 que a renovação não resolveu é a sessão que acabou; um 404 é o computador que já tinha saído. */
        private suspend fun <T> translated(block: suspend () -> T): T =
            try {
                block()
            } catch (failure: HttpException) {
                when (failure.code()) {
                    HTTP_UNAUTHORIZED -> throw MachinesSessionExpiredException(failure)
                    HTTP_NOT_FOUND -> throw MachineNotFoundException(failure)
                    else -> throw failure
                }
            }
    }
