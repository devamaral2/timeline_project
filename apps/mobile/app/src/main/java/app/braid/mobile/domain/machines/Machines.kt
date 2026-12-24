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

/** Um computador da pessoa. [online] vem pronto da API (um tempo só, no contrato); aqui só se lê. */
data class Machine(
    val id: String,
    val name: String,
    /** `linux`, `macos` ou `windows`. */
    val os: String,
    val appVersion: String,
    val programs: List<MachineProgramEntry>,
    val online: Boolean,
    val lastSeenAt: Instant,
)

interface MachinesRepository {
    suspend fun list(): List<Machine>

    /** Esquece o computador: se o app dele segue aberto, o próximo sinal o põe de volta. */
    suspend fun remove(id: String)
}

/** O 401 que a renovação não resolveu. */
class MachinesSessionExpiredException(
    cause: Throwable,
) : Exception(cause)

/** O computador já tinha saído da lista (outra tela, ou a lista velha). */
class MachineNotFoundException(
    cause: Throwable,
) : Exception(cause)
