package app.braid.mobile.domain.deploy

import java.time.Instant

/**
 * As frases da lista de Sessões. O desenho aprovado escreve "estado · feitas/total etapas" ("feito · 3/3 etapas"); o web
 * ainda escreve "estado · N etapas" e será alinhado a ele.
 */
fun deploySessionMeta(session: DeploySession): String {
    val progress = deploySessionProgress(session)
    return "${deploySessionState(session).label} · ${progress.done}/${progress.total} ${if (progress.total == 1) "etapa" else "etapas"}"
}

private fun joinWords(vararg words: String?): String = words.filterNotNull().filter { it.isNotEmpty() }.joinToString(" ")

/** O nome da linha da sessão para o leitor de tela: o título, a frase e a duração, na ordem do texto do botão no web. */
fun deploySessionAccessibleName(
    session: DeploySession,
    now: Instant,
): String = joinWords(session.title, deploySessionMeta(session), deploySessionDurationMs(session, now)?.let(::deployDurationLabel))

/** O nome da linha da etapa para o leitor de tela: o nome, a observação, a palavra do estado e a duração. */
fun deployStepAccessibleName(
    step: DeployStep,
    now: Instant,
): String = joinWords(step.name, step.remark, step.state.label, deployStepDurationMs(step, now)?.let(::deployDurationLabel))
