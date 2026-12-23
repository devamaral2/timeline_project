package app.braid.mobile.ui.navigation

import app.braid.mobile.domain.session.SessionState

/** A tela para onde a sessão leva, e de quem ela é ([who] vazio sem ninguém). */
internal data class SessionArrival(
    val who: String,
    val target: Any,
)

/**
 * A sessão manda: entrar abre a Agenda, e perdê-la (renovação recusada, sair) volta ao login. Só a troca de quem entrou
 * ([routed] é o último levado) muda de tela: a Activity recriada fica onde estava. `null` quando não há para onde ir.
 */
internal fun sessionArrival(
    session: SessionState,
    routed: String?,
): SessionArrival? {
    val arrival =
        when (session) {
            is SessionState.SignedIn -> SessionArrival(session.user.userId, AgendaRoute)
            SessionState.SignedOut -> SessionArrival("", LoginRoute)
            SessionState.Unknown -> null
        }
    return arrival?.takeIf { it.who != routed }
}

/** O que a abertura da Activity pede à navegação: o detalhe de uma tarefa e o chat. */
internal data class LaunchRequest(
    val task: String?,
    val chat: Boolean,
)

/**
 * A Activity recriada relê o mesmo Intent, e a navegação volta onde estava: só a abertura de verdade pede o que ele leva. A
 * tarefa que ainda esperava o login ([pendingTask]) vem do estado guardado.
 */
internal fun launchRequest(
    recreated: Boolean,
    intentTask: String?,
    pendingTask: String?,
    intentChat: Boolean,
): LaunchRequest = if (recreated) LaunchRequest(pendingTask, chat = false) else LaunchRequest(intentTask, intentChat)
