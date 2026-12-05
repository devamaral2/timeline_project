package app.braid.mobile.domain.deploy

import java.time.Instant
import kotlin.math.max

/*
 * As regras do detalhe da tarefa de deploy, portadas de `apps/web/src/lib/deploy/deploy-run-model.ts` e conferidas
 * contra as saídas dessa função (fixture `deploy-model`): o estado da sessão a partir das etapas, a sessão aberta e a
 * etapa escolhida por padrão, o andamento, as durações e o texto de Informações e de Falha.
 */

private const val MILLIS_PER_SECOND = 1_000L
private const val SECONDS_PER_MINUTE = 60L
private const val MINUTES_PER_HOUR = 60L
private const val COMMIT_SHORT_LENGTH = 9

/** O host do `braid-deploy`: o instantâneo não o carrega, e o pipeline só tem este. */
private const val DEPLOY_DESTINATION = "braid-deploy"
private const val NO_VALUE = "—"
private const val DEPLOY_STEP_ID = "deploy"
private const val MOBILE_STEP_ID = "mobile"
const val DEPLOY_TIMER_NOTICE = "O commit ficou marcado como falho: o timer não repete até a main mudar."

/** Os estados em que a etapa terminou sem falha: o aviso é feito, e a pulada não precisou rodar. */
private val FINISHED_WITHOUT_FAILURE = setOf(DeployStepState.Passed, DeployStepState.Warning, DeployStepState.Skipped)

/**
 * Falhou se alguma etapa falhou; senão executando se alguma roda; senão interrompida (estado terminal) se alguma etapa
 * foi interrompida; senão feito se todas terminaram sem falha; senão na fila.
 */
fun deploySessionState(session: DeploySession): DeploySessionState {
    val states = session.steps.map { it.state }
    return when {
        DeployStepState.Failed in states -> DeploySessionState.Failed
        DeployStepState.Running in states -> DeploySessionState.Running
        DeployStepState.Stopped in states -> DeploySessionState.Stopped
        states.isNotEmpty() && states.all { it in FINISHED_WITHOUT_FAILURE } -> DeploySessionState.Passed
        else -> DeploySessionState.Pending
    }
}

/** A sessão que vem aberta: a que falhou, senão a que roda; sem nenhuma das duas, todas fechadas (`null`). */
fun openSessionId(sessions: List<DeploySession>): String? {
    val states = sessions.map { it to deploySessionState(it) }
    return (
        states.firstOrNull {
            it.second == DeploySessionState.Failed
        } ?: states.firstOrNull { it.second == DeploySessionState.Running }
    )?.first?.id
}

/** A etapa escolhida numa sessão: a que falhou, senão a que roda, senão a última. */
fun selectedStepId(session: DeploySession): String? =
    (
        session.steps.firstOrNull { it.state == DeployStepState.Failed }
            ?: session.steps.firstOrNull { it.state == DeployStepState.Running }
            ?: session.steps.lastOrNull()
    )?.id

private fun isFinishedStep(step: DeployStep): Boolean = step.state != DeployStepState.Pending && step.state != DeployStepState.Running

/** As etapas que terminaram e quantas há. [label] é "5 de 7 etapas" (singular com uma só). */
data class DeployProgress(
    val done: Int,
    val total: Int,
) {
    val label: String get() = "$done de $total ${if (total == 1) "etapa" else "etapas"}"
}

/** Quantas etapas terminaram (qualquer uma que não está na fila nem executando) e quantas há. */
fun deployProgress(run: DeployRun): DeployProgress {
    val steps = run.sessions.flatMap { it.steps }
    return DeployProgress(steps.count(::isFinishedStep), steps.size)
}

/** As etapas da sessão que terminaram sobre o total, com a mesma conta do andamento da execução. */
fun deploySessionProgress(session: DeploySession): DeployProgress =
    DeployProgress(session.steps.count(::isFinishedStep), session.steps.size)

/** "42 s", "1 min 05 s", "1 h 02 min". */
fun deployDurationLabel(ms: Long): String {
    val seconds = max(0L, Math.floorDiv(ms, MILLIS_PER_SECOND))
    if (seconds < SECONDS_PER_MINUTE) return "$seconds s"
    val minutes = seconds / SECONDS_PER_MINUTE
    if (minutes < MINUTES_PER_HOUR) return "$minutes min ${(seconds % SECONDS_PER_MINUTE).toString().padStart(2, '0')} s"
    return "${minutes / MINUTES_PER_HOUR} h ${(minutes % MINUTES_PER_HOUR).toString().padStart(2, '0')} min"
}

/** Do começo ao fim; a etapa que roda conta até [now]; a que não começou não tem duração. */
fun deployStepDurationMs(
    step: DeployStep,
    now: Instant,
): Long? {
    val started = step.startedAt ?: return null
    val end = step.finishedAt?.toEpochMilli() ?: if (step.state == DeployStepState.Running) now.toEpochMilli() else return null
    return max(0L, end - started.toEpochMilli())
}

/** Do primeiro começo ao último fim das etapas; com etapa rodando, até [now]; sem etapa começada, nada. */
fun deploySessionDurationMs(
    session: DeploySession,
    now: Instant,
): Long? {
    val started = session.steps.mapNotNull { it.startedAt?.toEpochMilli() }
    if (started.isEmpty()) return null
    val finished = session.steps.mapNotNull { it.finishedAt?.toEpochMilli() }
    val running = session.steps.any { it.state == DeployStepState.Running }
    val end = if (running || finished.isEmpty()) now.toEpochMilli() else finished.max()
    return max(0L, end - started.min())
}

/** A tela só relê o detalhe enquanto o pipeline roda. */
fun isDeployRunning(run: DeployRun): Boolean = run.status == DeployRunStatus.Running

/** O tempo decorrido da execução: do começo ao fim, ou até [now] enquanto roda. */
fun deployRunElapsedMs(
    run: DeployRun,
    now: Instant,
): Long = max(0L, (run.finishedAt ?: now).toEpochMilli() - run.startedAt.toEpochMilli())

private fun DeployRun.hasStep(id: String): Boolean = sessions.any { session -> session.steps.any { it.id == id } }

/** As Informações: o commit curto com a mensagem, o disparo, o destino e se os testes do mobile rodaram ("sim" ou "não"). */
data class DeployFacts(
    val commit: String,
    val message: String,
    val trigger: String,
    val destination: String,
    val mobileTests: String,
)

fun deployRunFacts(run: DeployRun): DeployFacts =
    DeployFacts(
        commit = run.commit.take(COMMIT_SHORT_LENGTH),
        message = run.message,
        trigger = if (run.trigger == DeployTrigger.Timer) "automático, a cada 2 minutos" else "manual",
        destination = if (run.hasStep(DEPLOY_STEP_ID)) DEPLOY_DESTINATION else NO_VALUE,
        mobileTests = if (run.hasStep(MOBILE_STEP_ID)) "sim" else "não",
    )

/**
 * "Começou às 10:00" e, quando falhou, "e parou às 10:09"; se a falha veio antes de o deploy começar, "Nada foi
 * implantado." [clock] formata um instante como HH:MM no fuso da timeline.
 */
fun deployStartedLine(
    run: DeployRun,
    clock: (Instant) -> String,
): String {
    val started = "Começou às ${clock(run.startedAt)}"
    val finishedAt = run.finishedAt
    if (run.status != DeployRunStatus.Failed || finishedAt == null) return started
    val stopped = "$started e parou às ${clock(finishedAt)}."
    val deployStep = run.sessions.flatMap { it.steps }.firstOrNull { it.id == DEPLOY_STEP_ID }
    val neverDeployed = deployStep != null && (deployStep.state == DeployStepState.Pending || deployStep.state == DeployStepState.Skipped)
    return if (neverDeployed) "$stopped Nada foi implantado." else stopped
}

/** A seção Falha: a conclusão do pipeline, a etapa que falhou e o aviso do timer. */
data class DeployFailure(
    val conclusion: String?,
    val stepName: String?,
    val timerNotice: String,
)

/** Só quando o deploy falhou; `null` nos outros status. */
fun deployFailure(run: DeployRun): DeployFailure? {
    if (run.status != DeployRunStatus.Failed) return null
    val failedStep = run.sessions.flatMap { it.steps }.firstOrNull { it.state == DeployStepState.Failed }
    return DeployFailure(run.conclusion, failedStep?.name, DEPLOY_TIMER_NOTICE)
}
