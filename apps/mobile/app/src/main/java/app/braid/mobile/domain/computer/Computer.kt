package app.braid.mobile.domain.computer

import kotlinx.coroutines.channels.ReceiveChannel
import kotlinx.coroutines.flow.Flow

/*
 * O computador da pessoa (ADR 0064 e 0065) visto pelo app: como a tela está, como ligá-la, a conexão que a mostra e quem a
 * controla. Port de `apps/web/src/components/computer/`.
 */

/** Por que não há tela; [code] é o do contrato (`computerScreenStateSchema`). */
enum class UnavailableReason(
    val code: String,
) {
    NotConfigured("not_configured"),
    LocalMode("local_mode"),
    Unreachable("unreachable"),
    ;

    companion object {
        fun fromCode(code: String?): UnavailableReason = entries.firstOrNull { it.code == code } ?: Unreachable
    }
}

/** A resposta de `GET /api/computer/screen`. */
sealed interface ScreenState {
    data object Ready : ScreenState

    data object Starting : ScreenState

    data class Unavailable(
        val reason: UnavailableReason,
    ) : ScreenState
}

/** A resposta de `POST /api/computer/wake`. [Unmanaged]: a instalação não liga computadores; a tela segue sozinha. */
sealed interface PowerState {
    data object Running : PowerState

    data object Waking : PowerState

    data class Waiting(
        val awake: Int?,
        val max: Int?,
    ) : PowerState

    data object StartFailed : PowerState

    data object Unmanaged : PowerState
}

/** O computador visto pela página: [Checking] é o primeiro pedido sem resposta; [Ready] é ligado, ou sem o que ligar. */
sealed interface ComputerPower {
    data object Checking : ComputerPower

    data object Waking : ComputerPower

    data class Waiting(
        val awake: Int?,
        val max: Int?,
    ) : ComputerPower

    data object Failed : ComputerPower

    data object Ready : ComputerPower
}

/** A tela ao vivo na página. [Lost]: a ligação caiu e o app tenta de novo. */
sealed interface ScreenView {
    data object Connecting : ScreenView

    data object Connected : ScreenView

    data object Lost : ScreenView

    data object Offline : ScreenView

    data object Starting : ScreenView

    data class Unavailable(
        val reason: UnavailableReason,
    ) : ScreenView
}

enum class ControlState(
    val code: String,
) {
    Viewing("viewing"),
    Waiting("waiting"),
    Controlling("controlling"),
}

enum class ControlReason(
    val code: String,
) {
    Released("released"),
    Taken("taken"),
    Expired("expired"),
}

/** Quem controla a tela, do ponto de vista desta conexão. */
data class ControlView(
    val state: ControlState = ControlState.Viewing,
    val reason: ControlReason? = null,
)

/** A resposta do box sobre o controle (`computerScreenControlSchema`); o [token] serve para retomá-lo numa reconexão. */
data class ControlMessage(
    val state: ControlState,
    val reason: ControlReason?,
    val token: String?,
) {
    /** Sem o passe: nada dele vai parar num log. */
    override fun toString() = "ControlMessage(state=$state, reason=$reason)"
}

/** O que a conexão pede sobre o controle. */
sealed interface ControlRequest {
    data object Take : ControlRequest

    data class Resume(
        val token: String,
    ) : ControlRequest {
        override fun toString() = "Resume"
    }

    data object Release : ControlRequest
}

/** O que chega pela conexão da tela: o fluxo RFB (binário) ou o controle (texto). */
sealed interface LinkMessage {
    class Screen(
        val bytes: ByteArray,
    ) : LinkMessage

    data class Control(
        val message: ControlMessage,
    ) : LinkMessage
}

/** A conexão aberta da tela. [incoming] fecha quando a conexão cai, por qualquer motivo. */
interface ScreenLink {
    val incoming: ReceiveChannel<LinkMessage>

    fun send(bytes: ByteArray)

    fun send(request: ControlRequest)

    fun close()
}

/** Quem é a pessoa vem só da sessão: nenhum pedido leva o id de ninguém nem de um computador. */
interface ComputerRepository {
    suspend fun screenState(): ScreenState

    /** Liga o computador (e conta como uso); com [retry], tenta na hora o que não tinha ligado. */
    suspend fun wake(retry: Boolean): PowerState

    /** Pede um bilhete novo e abre a conexão da tela. */
    suspend fun openScreen(): ScreenLink
}

/** Se o aparelho tem rede: sem ela a tela avisa e espera. */
interface Connectivity {
    val online: Flow<Boolean>
}

/** As esperas do web (`use-computer-power.ts` e `use-computer-screen.ts`), em milissegundos. */
data class ComputerTiming(
    val wakingMs: Long = 1_000,
    val waitingMs: Long = 2_000,
    /** Ligado, renova o uso: o auth o considera vencido depois de 2 minutos sem notícia. */
    val runningMs: Long = 30_000,
    val afterErrorMs: Long = 5_000,
    val lostMs: List<Long> = listOf(1_000, 2_000, 4_000, 8_000, 10_000),
    val startingMs: Long = 1_000,
    val unavailableMs: Long = 10_000,
)
