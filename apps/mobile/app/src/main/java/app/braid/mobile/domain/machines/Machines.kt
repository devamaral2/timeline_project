package app.braid.mobile.domain.machines

import java.time.Instant

/*
 * Os computadores da pessoa na página "Provedores" (spec #501, ticket #527; ADR 0090). O relato é do app do
 * computador e a API só guarda: aqui o app lê a lista e remove, sem nunca relatar.
 */

/** De quanto em quanto se relê os computadores com a página à vista: o `MACHINES_POLL_MS` do `models-screen.tsx` do web. */
const val MACHINES_POLL_MS = 30_000L

/**
 * Os programas de agente que o app do computador relata, na ordem de `MACHINE_PROGRAMS` do contrato. [wayName] é o nome do
 * programa como via local de um serviço; [loginCommand], o comando oficial de entrar na conta (o app nunca vê a senha).
 */
enum class MachineProgram(
    val code: String,
    val shortName: String,
    val wayName: String,
    val loginCommand: String,
) {
    Claude("claude", "Claude", "Claude (local)", "claude auth login"),
    OpenCode("opencode", "OpenCode", "OpenCode (local)", "opencode auth login"),
    Codex("codex", "Codex", "Codex (local)", "codex login"),
}

enum class MachineProgramState(
    val code: String,
    val text: String,
) {
    Ready("ready", "pronto"),
    SignedOut("signed_out", "sem conta"),
    Missing("missing", "não instalado"),
}

/** O que um computador relatou de um programa. [version] é nula quando falta ou não deu para ler. */
data class MachineProgramEntry(
    val program: MachineProgram,
    val state: MachineProgramState,
    val version: String?,
)

/** Se o modelo roda bem, fica lento ou não cabe, pela memória do computador (o `fit` do contrato). */
enum class ModelFit(
    val code: String,
    val text: String,
) {
    Good("good", "Roda bem neste computador"),
    Slow("slow", "Fica lento neste computador"),
    No("no", "Não cabe na memória livre agora"),
}

enum class ModelState(
    val code: String,
) {
    Available("available"),
    Downloading("downloading"),
    Ready("ready"),
}

/** Por que o último pedido não andou (o `failure` do contrato). [InUse] é o pedido de excluir recusado: o modelo está respondendo. */
enum class ModelFailure(
    val code: String,
) {
    NoSpace("no_space"),
    NeedsProgram("needs_program"),
    DoesNotFit("does_not_fit"),
    Failed("failed"),
    InUse("in_use"),
}

/** Baixar um modelo, parar o download ou excluir o arquivo: o que a pessoa pede, de longe, ao computador. */
enum class ModelRequestAction(
    val code: String,
) {
    Download("download"),
    Stop("stop"),
    Delete("delete"),
}

/** O pedido de longe que o computador ainda não leu. */
data class ModelRequest(
    val id: Long,
    val action: ModelRequestAction,
    val requestedAt: Instant,
)

/** Um modelo que o computador relatou, com o pedido de longe que espera por ele, se houver. */
data class MachineModel(
    val id: String,
    val name: String,
    val company: String,
    val companyId: String,
    /** O tamanho do arquivo, em bytes. */
    val bytes: Long,
    /** A memória RAM recomendada, em GB. */
    val ramGb: Int,
    /** Uma frase sobre para que serve; nula no que veio do Ollama. */
    val description: String?,
    /** Nulo enquanto nenhum computador mediu o modelo: um que a pessoa pediu e ele ainda não leu. */
    val fit: ModelFit?,
    val state: ModelState,
    /** Só enquanto baixa. */
    val downloadedBytes: Long?,
    val failure: ModelFailure?,
    val request: ModelRequest?,
)

/** Um computador da pessoa. [online] vem pronto da API (um tempo só, no contrato); aqui só se lê. */
data class Machine(
    val id: String,
    val name: String,
    /** `linux`, `macos` ou `windows`. */
    val os: String,
    val appVersion: String,
    val programs: List<MachineProgramEntry>,
    /** Os modelos que o computador sabe rodar, na ordem do relato. */
    val models: List<MachineModel>,
    val online: Boolean,
    val lastSeenAt: Instant,
)

/** Um modelo do catálogo do app do computador: o que se pode instalar, mesmo sem nenhum computador (ADR 0093). */
data class CatalogModel(
    val id: String,
    val name: String,
    val company: String,
    val companyId: String,
    /** Uma frase sobre para que o modelo serve. */
    val description: String,
    /** O tamanho do arquivo, em bytes. */
    val bytes: Long,
    /** A memória RAM recomendada, em GB. */
    val ramGb: Int,
)

/** O que `GET /api/ai/machines` devolve: os computadores da pessoa e o catálogo do que o app deles instala. */
data class MachineList(
    val machines: List<Machine>,
    val catalog: List<CatalogModel>,
)

/** O que a API devolve ao aceitar a mensagem para o computador: a conversa que o chat acompanha (`MachineTurnAccepted`). */
data class MachineTurnAccepted(
    /** O id da conversa (o mesmo de `GET /api/requests/{id}`). */
    val requestId: String,
    val turnId: String,
    /** Só na chamada que criou o turno: o reenvio do mesmo id devolve falso e o mesmo resto. */
    val created: Boolean,
)

interface MachinesRepository {
    suspend fun list(): MachineList

    /**
     * Manda a mensagem a um modelo pronto de um computador ligado (ADR 0093): a API abre (ou continua) a conversa e o turno e
     * entrega a ordem ao app do computador, que roda o modelo lá. [id] é estável por mensagem (a chave do envio, o id do turno
     * e, na conversa nova, o da sessão): reenviar o mesmo [id] é seguro. [sessionId] só vai ao continuar a conversa. Só texto.
     * As recusas sobem como [app.braid.mobile.domain.chat.ChatRequestException], com o texto que o web dá a cada uma.
     */
    suspend fun sendTurn(
        machineId: String,
        id: String,
        modelId: String,
        message: String,
        sessionId: String?,
        /** A pessoa leu o aviso de dado sensível e enviou mesmo assim. */
        allowSensitive: Boolean = false,
    ): MachineTurnAccepted

    /** Esquece o computador: se o app dele segue aberto, o próximo sinal o põe de volta. */
    suspend fun remove(id: String)

    /**
     * Pede de longe, ao computador, que baixe um modelo, pare o download ou exclua o arquivo (ticket #532, ADR 0100). O pedido
     * é um desejo gravado: o computador o lê no próximo relato. Devolve o computador como ficou, com o pedido no modelo. Para
     * baixar, o modelo é um sugerido, um que o computador relatou ou um achado em [searchOllama] (o `id` de [OllamaTag]).
     */
    suspend fun requestModel(
        machineId: String,
        modelId: String,
        action: ModelRequestAction,
    ): Machine

    /** As famílias da biblioteca do Ollama que casam com as palavras. Quem fala com o Ollama é a API. */
    suspend fun searchOllama(query: String): List<OllamaModel>

    /** As versões de uma família do Ollama que dão para baixar. */
    suspend fun ollamaTags(name: String): OllamaTags
}

/** O 401 que a renovação não resolveu. */
class MachinesSessionExpiredException(
    cause: Throwable,
) : Exception(cause)

/** O computador já tinha saído da lista (outra tela, ou a lista velha). */
class MachineNotFoundException(
    cause: Throwable,
) : Exception(cause)

/** O computador já tem modelos demais na lista dele (`model_limit_reached`). */
class ModelLimitReachedException(
    cause: Throwable,
) : Exception(cause)

/**
 * O Ollama recusou a busca ou o download: [code] é um de `ollama_unavailable`, `ollama_model_not_found` ou
 * `ollama_model_not_supported`.
 */
class OllamaRefusedException(
    val code: String,
    cause: Throwable,
) : Exception(code, cause)

/** O modelo não está mais no último relato do computador (`model_not_on_machine`), ou o computador saiu da lista. */
class ModelNotOnMachineException(
    cause: Throwable,
) : Exception(cause)

/** Baixar o que o relato diz que não cabe (`model_does_not_fit`). */
class ModelDoesNotFitException(
    cause: Throwable,
) : Exception(cause)
