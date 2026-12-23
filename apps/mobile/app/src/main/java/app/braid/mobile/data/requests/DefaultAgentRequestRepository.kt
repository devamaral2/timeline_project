package app.braid.mobile.data.requests

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.http.HTTP_CONFLICT
import app.braid.mobile.data.http.HTTP_FORBIDDEN
import app.braid.mobile.data.http.HTTP_NOT_FOUND
import app.braid.mobile.data.http.translatingStartFailures
import app.braid.mobile.domain.request.AgentRequest
import app.braid.mobile.domain.request.AgentRequestRepository
import app.braid.mobile.domain.request.CANCEL_REFUSED_TEXT
import app.braid.mobile.domain.request.EditEntityType
import app.braid.mobile.domain.request.FoodRequestCancelException
import app.braid.mobile.domain.request.LocalChatCancelException
import app.braid.mobile.domain.request.ModelSelection
import app.braid.mobile.domain.request.RequestCancelRefusedException
import app.braid.mobile.domain.request.RequestNotFoundException
import app.braid.mobile.domain.request.RequestStarted
import app.braid.mobile.domain.task.TaskSituation
import kotlinx.serialization.Serializable
import retrofit2.HttpException
import javax.inject.Inject

/** As mensagens de `ConflictError` do cancelamento (`dual-read-requests.ts`), que o corpo `{ error }` traz. */
private const val FOOD_CANCEL_CONFLICT = "Delete the food artifact to stop its generation"
private const val LOCAL_CANCEL_CONFLICT = "A local chat turn is cancelled on the desktop only; the API does not run it"

@Serializable
private data class CancelRefusalDto(
    val error: String? = null,
)

class DefaultAgentRequestRepository
    @Inject
    constructor(
        private val api: RequestsApi,
        private val started: RequestStarted = RequestStarted(),
    ) : AgentRequestRepository {
        override suspend fun request(id: String): AgentRequest =
            try {
                api.request(id).toDomain()
            } catch (failure: HttpException) {
                // O pedido de outro usuário responde como o que não existe (404): a tela diz só que não há pedido.
                if (failure.code() == HTTP_NOT_FOUND || failure.code() == HTTP_FORBIDDEN) throw RequestNotFoundException(failure)
                throw failure
            }

        override suspend fun list(limit: Int): List<AgentRequest> = api.list(limit).map { it.toDomain() }

        override suspend fun setReviewChoice(
            id: String,
            choice: TaskSituation,
        ) {
            api.setReviewChoice(id, ReviewChoiceBody(choice.code))
        }

        override suspend fun start(
            userId: String,
            text: String,
            sessionId: String?,
            clientMessageId: String,
        ): String = api.start(StartRequestBody(userId, text, sessionId, clientMessageId)).requestId.also { started.notifyStarted() }

        override suspend fun startEdit(
            userId: String,
            text: String,
            entityType: EditEntityType,
            entityId: String,
            selection: ModelSelection?,
        ): String =
            translatingStartFailures {
                api.startEdit(StartEditBody(userId, text, entityType.code, entityId, selection?.toDto())).requestId
            }.also { started.notifyStarted() }

        override suspend fun cancel(id: String): AgentRequest =
            try {
                api.cancel(id).toDomain()
            } catch (failure: HttpException) {
                if (failure.code() == HTTP_CONFLICT) throw cancelRefusal(failure)
                throw failure
            }

        /** O 409 do cancelamento tem dois corpos `{ error }` distintos; sem um deles não se afirma motivo nenhum. */
        private fun cancelRefusal(failure: HttpException): RequestCancelRefusedException {
            val reason =
                runCatching {
                    BraidJson
                        .decodeFromString(
                            CancelRefusalDto.serializer(),
                            failure
                                .response()
                                ?.errorBody()
                                ?.string()
                                .orEmpty(),
                        ).error
                }.getOrNull()
            return when (reason) {
                FOOD_CANCEL_CONFLICT -> FoodRequestCancelException(failure)
                LOCAL_CANCEL_CONFLICT -> LocalChatCancelException(failure)
                else -> RequestCancelRefusedException(CANCEL_REFUSED_TEXT, failure)
            }
        }
    }
