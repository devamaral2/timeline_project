package app.braid.mobile.domain.chat

import app.braid.mobile.domain.request.AgentRequest
import app.braid.mobile.domain.request.AnswerTo
import app.braid.mobile.domain.request.FreeUsage
import app.braid.mobile.domain.request.ModelOffException
import app.braid.mobile.domain.request.ModelOptions
import app.braid.mobile.domain.request.ModelSelection
import app.braid.mobile.domain.request.isModelSettingsCode
import app.braid.mobile.domain.task.TaskSituation

/** Por que um pedido falhou ou não chegou; cada código tem o seu texto em [chatFailureText]. */
enum class ChatFailureCode(
    val code: String,
) {
    InvalidInput("invalid_input"),
    Forbidden("forbidden"),
    LimitReached("limit_reached"),
    SensitiveData("sensitive_data"),
    ModelKeyMissing("model_key_missing"),
    ModelKeyRefused("model_key_refused"),
    ModelRetired("model_retired"),
    ModelNoCredit("model_no_credit"),
    ModelNoRoom("model_no_room"),
    MachineOffline("machine_offline"),
    MachineFailed("machine_failed"),
    FreeLimitReached("free_limit_reached"),
    FreeStepLimit("free_step_limit"),
    FreeUnavailable("free_unavailable"),
    AdminOnlyModel("admin_only_model"),
    OpenRunLimit("open_run_limit"),
    PromptInjection("prompt_injection"),
    Conflict("conflict"),
    Unavailable("unavailable"),
    Cancelled("cancelled"),
    Interrupted("interrupted"),
    Internal("internal"),
    ConnectionLost("connection_lost"),
    ConnectionFailed("connection_failed"),
    SessionExpired("session_expired"),
    ;

    /**
     * Falhas de rede ou de sessão: reenviar a mesma mensagem (mesmo id) não abre um segundo pedido, porque a API devolve o
     * que já aceitou. As demais são do pedido; "Tentar de novo" abre um pedido novo.
     */
    val resumable: Boolean get() = this == ConnectionFailed || this == ConnectionLost || this == SessionExpired

    /**
     * Os erros do modelo da pessoa (chave apagada ou recusada, modelo aposentado) e do uso grátis (total esgotado, teto de
     * passos, app sem a chave grátis, modelo só do administrador): a conversa oferece o atalho para Configurações → Provedores.
     */
    val modelSettings: Boolean get() = isModelSettingsCode(code)

    companion object {
        fun fromCode(code: String?): ChatFailureCode = entries.firstOrNull { it.code == code } ?: Internal
    }
}

/** Uma chamada ao pedido que falhou, já traduzida no código que a conversa mostra. */
class ChatRequestException(
    val failure: ChatFailureCode,
    cause: Throwable? = null,
    /** O texto que o servidor escreveu para a pessoa, quando ele diz mais que o do código. */
    val text: String? = null,
) : Exception("Pedido ao assistente falhou: ${failure.code}", cause)

/** Por que a API não aceitou a opção tocada: já respondida (409) ou não é uma pergunta desta conversa (404). */
enum class AnswerRefusal { Answered, Gone }

class AnswerRefusedException(
    val refusal: AnswerRefusal,
    cause: Throwable? = null,
) : Exception("Resposta à pergunta recusada: $refusal", cause)

interface ChatRepository {
    /**
     * Abre o pedido em texto e devolve o id. O [clientMessageId] estável faz o reenvio devolver o mesmo pedido. Com
     * [selection] (a escolha que o campo mostra), os agentes do pedido rodam com esse provedor, modelo e esforço; `null`
     * deixa o modelo do servidor.
     */
    suspend fun start(
        userId: String,
        text: String,
        sessionId: String?,
        clientMessageId: String,
        selection: ModelSelection?,
        /** A opção tocada de uma pergunta do Roteador; com ela a recusa da API sobe como [AnswerRefusedException]. */
        answerTo: AnswerTo? = null,
        /** A pessoa leu o aviso de dado sensível e enviou mesmo assim (ADR 0062). */
        allowSensitive: Boolean = false,
    ): String

    /**
     * Manda a mensagem ao modelo escolhido (ADR 0019) e devolve o pedido inteiro. Sem nenhum provedor com chave, sobe
     * [ModelOffException].
     */
    suspend fun sendModel(
        userId: String,
        text: String,
        sessionId: String?,
        clientMessageId: String,
        selection: ModelSelection,
        allowSensitive: Boolean = false,
    ): AgentRequest

    /** Os provedores, os modelos e a escolha padrão deste ambiente. Sem provedor com chave, sobe [ModelOffException]. */
    suspend fun modelOptions(): ModelOptions

    /**
     * O uso grátis da pessoa (`GET /api/ai/free-usage`, spec #436): o que o chat precisa saber quando não há provedor ligado
     * (o total acabou?). Qualquer falha vale `null`: o aviso comum.
     */
    suspend fun freeUsage(): FreeUsage?

    /**
     * Os comandos `/` do Claude Code da assinatura (ADR 0037): nativos, skills e comandos de plugins que a conversa do app
     * aceita. Com o provedor desligado neste ambiente (ou sem login na assinatura) a API responde 404: lista vazia.
     */
    suspend fun claudeCommands(): List<ClaudeCommand>

    /** Os comandos que a pessoa pode mandar como mensagem (ADR 0106): os da conversa e os das skills e dos MCPs dos agentes dela. */
    suspend fun personCommands(): List<PersonCommand>

    suspend fun request(id: String): AgentRequest

    /** Os pedidos do usuário, do mais novo para o mais antigo, sem o rastro. */
    suspend fun recent(): List<AgentRequest>

    suspend fun cancel(id: String): AgentRequest

    /**
     * Grava a escolha da conversa (`PUT /api/requests/{id}/skip-review`): Revisada, Guardada ou os dois desligados. Com o turno
     * terminado a situação muda no servidor na hora; quem chama já mostrou isso e desfaz se a chamada falhar.
     */
    suspend fun setReviewChoice(
        id: String,
        choice: TaskSituation,
    )
}
