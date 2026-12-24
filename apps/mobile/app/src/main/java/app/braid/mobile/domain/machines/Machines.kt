package app.braid.mobile.domain.machines

import java.time.Instant

/*
 * Os computadores da pessoa na página "Modelos e agentes" (spec #501, ticket #527; ADR 0090). O relato é do app do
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
    Good("good", "roda bem"),
    Slow("slow", "fica lento"),
    No("no", "não cabe"),
}

enum class ModelState(
    val code: String,
) {
    Available("available"),
    Downloading("downloading"),
    Ready("ready"),
}

/** Por que o último pedido não andou (o `failure` do contrato). */
enum class ModelFailure(
    val code: String,
) {
    NoSpace("no_space"),
    NeedsProgram("needs_program"),
    DoesNotFit("does_not_fit"),
    Failed("failed"),
}

/** Baixar um modelo ou parar o download: o que a pessoa pede, de longe, ao computador. */
enum class ModelRequestAction(
    val code: String,
) {
    Download("download"),
    Stop("stop"),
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
    val fit: ModelFit,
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

interface MachinesRepository {
    suspend fun list(): List<Machine>

    /** Esquece o computador: se o app dele segue aberto, o próximo sinal o põe de volta. */
    suspend fun remove(id: String)

    /**
     * Pede de longe, ao computador, que baixe um modelo ou pare o download (ticket #532). O pedido é um desejo gravado: o
     * computador o lê no próximo relato. Devolve o computador como ficou, com o pedido no modelo.
     */
    suspend fun requestModel(
        machineId: String,
        modelId: String,
        action: ModelRequestAction,
    ): Machine
}

/** O 401 que a renovação não resolveu. */
class MachinesSessionExpiredException(
    cause: Throwable,
) : Exception(cause)

/** O computador já tinha saído da lista (outra tela, ou a lista velha). */
class MachineNotFoundException(
    cause: Throwable,
) : Exception(cause)

/** O modelo não está mais no último relato do computador (`model_not_on_machine`), ou o computador saiu da lista. */
class ModelNotOnMachineException(
    cause: Throwable,
) : Exception(cause)

/** Baixar o que o relato diz que não cabe (`model_does_not_fit`). */
class ModelDoesNotFitException(
    cause: Throwable,
) : Exception(cause)
