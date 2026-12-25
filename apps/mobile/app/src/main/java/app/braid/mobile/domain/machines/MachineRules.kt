package app.braid.mobile.domain.machines

import app.braid.mobile.domain.request.ModelCompany
import app.braid.mobile.domain.request.ModelProvider
import java.time.Duration
import java.time.Instant

/*
 * As regras dos computadores da pessoa, as de `lib/machines/machines.ts` do web, conferidas pelas fixtures `machines-*`.
 * Quem diz se o computador está ligado é a API (`online`); aqui só se lê.
 */

/** O programa de cada serviço da página: o serviço que o programa local liga. */
val SERVICE_PROGRAM: Map<String, MachineProgram> =
    mapOf("anthropic" to MachineProgram.Claude, "opencode" to MachineProgram.OpenCode, "openai" to MachineProgram.Codex)

/** `Off` é o computador sem sinal: o que ele tem de cada programa não vale agora. */
enum class WayState(
    val code: String,
) {
    Ready("ready"),
    SignedOut("signed_out"),
    Missing("missing"),
    Off("off"),
}

/** Um programa local de um serviço, num computador. */
data class LocalWay(
    val machineId: String,
    val machineName: String,
    val program: MachineProgram,
    val state: WayState,
    /** O comando oficial de entrar, só quando falta a conta. */
    val command: String?,
    val lastSeenAt: Instant,
)

private fun MachineProgramState.way(): WayState =
    when (this) {
        MachineProgramState.Ready -> WayState.Ready
        MachineProgramState.SignedOut -> WayState.SignedOut
        MachineProgramState.Missing -> WayState.Missing
    }

/** As vias locais do programa, uma por computador que o conhece, na ordem da API; o computador sem sinal vem depois dos ligados. */
fun localWays(
    program: MachineProgram,
    machines: List<Machine>,
): List<LocalWay> {
    val ways =
        machines.mapNotNull { machine ->
            val entry = machine.programs.firstOrNull { it.program == program } ?: return@mapNotNull null
            val state = if (machine.online) entry.state.way() else WayState.Off
            LocalWay(
                machine.id,
                machine.name,
                program,
                state,
                if (state == WayState.SignedOut) program.loginCommand else null,
                machine.lastSeenAt,
            )
        }
    return ways.filter { it.state != WayState.Off } + ways.filter { it.state == WayState.Off }
}

/** Os serviços com um programa local pronto num computador ligado: entram em "Ligados". */
fun servicesWithLocalProgram(machines: List<Machine>): List<String> =
    SERVICE_PROGRAM.entries.filter { (_, program) -> localWays(program, machines).any { it.state == WayState.Ready } }.map { it.key }

/**
 * O Claude Code do computador que roda o próprio app está ligado para esta pessoa (ADR 0037): quem diz é a lista de modelos, que
 * só traz a conexão `claude_code` quando o programa responde e a conta é dela.
 */
fun claudeOnHost(companies: List<ModelCompany>): Boolean =
    companies.any { company -> company.models.any { model -> model.connections.any { it.provider == ModelProvider.ClaudeCode } } }

/** O nome do programa local de um serviço ("Claude (local)"), ou `null` quando o serviço não tem programa local. */
fun localWayName(serviceId: String): String? = SERVICE_PROGRAM[serviceId]?.wayName

/** O subtítulo de uma via local. */
fun wayText(
    way: LocalWay,
    now: Instant,
): String =
    when (way.state) {
        WayState.Ready -> MachineTexts.wayReady(way.machineName)
        WayState.SignedOut -> MachineTexts.waySignedOut(way.machineName)
        WayState.Missing -> MachineTexts.wayMissing(way.machineName)
        WayState.Off -> MachineTexts.wayOff(way.machineName, seenText(way.lastSeenAt, now))
    }

/** "visto há 5 min", "visto há 2 h", "visto há 3 dias". */
fun seenText(
    lastSeenAt: Instant,
    now: Instant,
): String {
    val minutes = maxOf(0L, Duration.between(lastSeenAt, now).toMinutes())
    if (minutes < 1) return MachineTexts.SEEN_NOW
    if (minutes < MINUTES_IN_HOUR) return MachineTexts.seenMinutes(minutes)
    val hours = minutes / MINUTES_IN_HOUR
    if (hours < HOURS_IN_DAY) return MachineTexts.seenHours(hours)
    return MachineTexts.seenDays(hours / HOURS_IN_DAY)
}

private const val MINUTES_IN_HOUR = 60L
private const val HOURS_IN_DAY = 24L

/** Uma linha da lista dos computadores. */
data class MachineRow(
    val id: String,
    val name: String,
    val os: String,
    val appVersion: String,
    val online: Boolean,
    /** "Ligado" ou "Desligado, visto há 2 h". */
    val status: String,
    /** "Claude: pronto", "OpenCode: sem conta", "Codex: não instalado", na ordem dos programas. */
    val programs: List<String>,
)

fun machineRow(
    machine: Machine,
    now: Instant,
): MachineRow {
    val told = machine.programs.associate { it.program to it.state }
    return MachineRow(
        id = machine.id,
        name = machine.name,
        os = MachineTexts.os(machine.os),
        appVersion = MachineTexts.appVersion(machine.appVersion),
        online = machine.online,
        status = if (machine.online) MachineTexts.ONLINE else MachineTexts.offline(seenText(machine.lastSeenAt, now)),
        programs =
            MachineProgram.entries.mapNotNull { program ->
                told[program]?.let { MachineTexts.programLine(program.shortName, it.text) }
            },
    )
}
