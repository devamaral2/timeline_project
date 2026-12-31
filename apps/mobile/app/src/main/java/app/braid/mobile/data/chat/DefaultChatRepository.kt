package app.braid.mobile.data.chat

import app.braid.mobile.data.http.HTTP_CONFLICT
import app.braid.mobile.data.http.HTTP_NOT_FOUND
import app.braid.mobile.data.http.translatingStartFailures
import app.braid.mobile.data.requests.AnswerToDto
import app.braid.mobile.data.requests.RequestsApi
import app.braid.mobile.data.requests.ReviewChoiceBody
import app.braid.mobile.data.requests.ScreenContextDto
import app.braid.mobile.data.requests.StartModelBody
import app.braid.mobile.data.requests.StartRequestBody
import app.braid.mobile.data.requests.toDomain
import app.braid.mobile.data.requests.toDto
import app.braid.mobile.domain.chat.AnswerRefusal
import app.braid.mobile.domain.chat.AnswerRefusedException
import app.braid.mobile.domain.chat.ChatRepository
import app.braid.mobile.domain.chat.ChatRequestException
import app.braid.mobile.domain.chat.ClaudeCommand
import app.braid.mobile.domain.chat.PersonCommand
import app.braid.mobile.domain.request.AgentRequest
import app.braid.mobile.domain.request.AnswerTo
import app.braid.mobile.domain.request.FreeUsage
import app.braid.mobile.domain.request.ModelOffException
import app.braid.mobile.domain.request.ModelOptions
import app.braid.mobile.domain.request.ModelSelection
import app.braid.mobile.domain.request.RequestStarted
import app.braid.mobile.domain.task.TaskSituation
import retrofit2.HttpException
import javax.inject.Inject

/** Onde o chat está: a Agenda (o agente decide se isso importa para o pedido). */
private val AgendaContext = ScreenContextDto("agenda")

/** O chat sobre as mesmas rotas de pedido que o detalhe da tarefa de agente usa, com os erros traduzidos para a conversa. */
class DefaultChatRepository
    @Inject
    constructor(
        private val api: RequestsApi,
        private val started: RequestStarted = RequestStarted(),
    ) : ChatRepository {
        override suspend fun start(
            userId: String,
            text: String,
            sessionId: String?,
            clientMessageId: String,
            selection: ModelSelection?,
            answerTo: AnswerTo?,
            allowSensitive: Boolean,
        ): String {
            val body =
                StartRequestBody(
                    userId,
                    text,
                    sessionId,
                    clientMessageId,
                    AgendaContext,
                    selection?.toDto(),
                    answerTo?.let { AnswerToDto(it.runId, it.optionId) },
                    allowSensitive.takeIf { it },
                )
            return refusingAnswers(answerTo != null) { call { api.start(body).requestId } }
                .also { started.notifyStarted() }
        }

        override suspend fun sendModel(
            userId: String,
            text: String,
            sessionId: String?,
            clientMessageId: String,
            selection: ModelSelection,
            allowSensitive: Boolean,
        ): AgentRequest =
            offWhenMissing {
                val body = StartModelBody(userId, text, sessionId, clientMessageId, selection.toDto(), allowSensitive.takeIf { it })
                call { api.startModel(body).toDomain() }
            }.also { started.notifyStarted() }

        override suspend fun modelOptions(): ModelOptions =
            offWhenMissing {
                // Uma resposta sem padrão legível é a de um servidor que este app não entende: o modo não liga.
                call { api.modelOptions().toDomain() } ?: throw ModelOffException()
            }

        override suspend fun freeUsage(): FreeUsage? =
            try {
                call { api.freeUsage().toDomain() }
            } catch (_: ChatRequestException) {
                null
            }

        override suspend fun claudeCommands(): List<ClaudeCommand> =
            try {
                call { api.claudeCommands().commands.map { it.toDomain() } }
            } catch (failure: ChatRequestException) {
                // O provedor desligado neste ambiente (ou sem login na assinatura): nenhum comando, e a mensagem com `/` segue.
                if ((failure.cause as? HttpException)?.code() == HTTP_NOT_FOUND) emptyList() else throw failure
            }

        override suspend fun personCommands(): List<PersonCommand> = call { api.chatCommands().commands.mapNotNull { it.toDomain() } }

        /** O 409 e o 404 de uma opção tocada dizem da pergunta, e não do envio. */
        private suspend fun <T> refusingAnswers(
            answering: Boolean,
            block: suspend () -> T,
        ): T =
            try {
                block()
            } catch (failure: ChatRequestException) {
                val refusal =
                    when ((failure.cause as? HttpException)?.code()) {
                        HTTP_CONFLICT -> AnswerRefusal.Answered
                        HTTP_NOT_FOUND -> AnswerRefusal.Gone
                        else -> null
                    }
                if (!answering || refusal == null) throw failure
                throw AnswerRefusedException(refusal, failure.cause)
            }

        /** Sem nenhum provedor com chave a API responde 404 antes de ler o corpo; o chat o trata como modo desligado. */
        private suspend fun <T> offWhenMissing(block: suspend () -> T): T =
            try {
                block()
            } catch (failure: ChatRequestException) {
                if ((failure.cause as? HttpException)?.code() == HTTP_NOT_FOUND) throw ModelOffException(failure.cause)
                throw failure
            }

        override suspend fun request(id: String): AgentRequest = call { api.request(id).toDomain() }

        override suspend fun recent(): List<AgentRequest> = call { api.recent().map { it.toDomain() } }

        override suspend fun cancel(id: String): AgentRequest = call { api.cancel(id).toDomain() }

        override suspend fun setReviewChoice(
            id: String,
            choice: TaskSituation,
        ) {
            call { api.setReviewChoice(id, ReviewChoiceBody(choice.code)) }
        }

        private suspend fun <T> call(block: suspend () -> T): T = translatingStartFailures(block = block)
    }
