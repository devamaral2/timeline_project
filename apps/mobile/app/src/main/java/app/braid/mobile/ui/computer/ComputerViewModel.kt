package app.braid.mobile.ui.computer

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.computer.ComputerPower
import app.braid.mobile.domain.computer.ComputerRepository
import app.braid.mobile.domain.computer.ComputerTiming
import app.braid.mobile.domain.computer.Connectivity
import app.braid.mobile.domain.computer.ControlMessage
import app.braid.mobile.domain.computer.ControlRequest
import app.braid.mobile.domain.computer.ControlState
import app.braid.mobile.domain.computer.ControlView
import app.braid.mobile.domain.computer.KeyStroke
import app.braid.mobile.domain.computer.Keysym
import app.braid.mobile.domain.computer.LinkMessage
import app.braid.mobile.domain.computer.RfbFramebuffer
import app.braid.mobile.domain.computer.RfbMessages
import app.braid.mobile.domain.computer.RfbSession
import app.braid.mobile.domain.computer.ScreenLink
import app.braid.mobile.domain.computer.ScreenState
import app.braid.mobile.domain.computer.ScreenView
import app.braid.mobile.domain.computer.UnavailableReason
import app.braid.mobile.domain.computer.followPower
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class ComputerUiState(
    val power: ComputerPower = ComputerPower.Checking,
    val view: ScreenView = ScreenView.Connecting,
    val control: ControlView = ControlView(),
    /** O toque e o teclado vão para o computador: o box confirmou o controle, e nada se pediu para devolvê-lo. */
    val input: Boolean = false,
    /** A imagem da conexão de agora; [revision] muda a cada atualização dela. */
    val framebuffer: RfbFramebuffer? = null,
    val revision: Long = 0,
) {
    /** O computador ainda não está ligado: a tela nem é pedida. */
    val off: Boolean get() = power == ComputerPower.Waking || power is ComputerPower.Waiting || power == ComputerPower.Failed

    val connected: Boolean get() = !off && view == ScreenView.Connected

    /** O computador não ligou: há o que tentar de novo. */
    val failed: Boolean get() = power == ComputerPower.Failed
}

/**
 * A tela do computador (ADR 0064 e 0065), como `ComputerScreen.tsx`: com a página à vista, acorda o computador e renova o
 * uso, e com ele ligado mantém a conexão da tela, um bilhete novo por tentativa. Fora de vista a conexão cai, e o box devolve
 * o controle ao agente se ninguém o retomar; girar o aparelho não passa por aqui. A tela nasce só para ver (#438).
 */
@HiltViewModel
class ComputerViewModel
    @Inject
    constructor(
        private val computer: ComputerRepository,
        connectivity: Connectivity,
        private val timing: ComputerTiming,
    ) : ViewModel() {
        private val mutableState = MutableStateFlow(ComputerUiState())
        val state: StateFlow<ComputerUiState> = mutableState.asStateFlow()

        private var visible = false
        private var online = true
        private var powerJob: Job? = null
        private var screenJob: Job? = null
        private var link: ScreenLink? = null

        /** O passe do controle desta página: com ele uma reconexão o retoma. Só existe na memória. */
        private var controlToken: String? = null

        /** "Tentar de novo": o próximo pedido de ligar tenta na hora. */
        private var retryPower = false

        @Volatile private var attempt = 0

        init {
            viewModelScope.launch { connectivity.online.collect(::onNetwork) }
        }

        /** A página está à vista (ou voltou a estar, depois do segundo plano). */
        fun setVisible(value: Boolean) {
            if (value == visible) return
            visible = value
            if (value) {
                mutableState.update { it.copy(power = ComputerPower.Checking) }
                followPower()
            } else {
                powerJob?.cancel()
                stopScreen()
            }
        }

        fun retry() {
            retryPower = true
            mutableState.update { it.copy(power = ComputerPower.Waking) }
            syncScreen()
            if (visible) followPower()
        }

        fun take() {
            link?.send(ControlRequest.Take)
        }

        /** Antes de o box responder nada mais sai daqui, e uma reconexão não retoma o que se devolveu. */
        fun release() {
            controlToken = null
            mutableState.update { it.copy(input = false) }
            link?.send(ControlRequest.Release)
        }

        /** Um movimento ou clique, nas coordenadas da tela do computador. */
        fun pointer(
            buttons: Int,
            x: Int,
            y: Int,
        ) {
            if (canSend()) link?.send(RfbMessages.pointerInput(buttons, x, y))
        }

        fun type(strokes: List<KeyStroke>) {
            if (!canSend()) return
            val open = link ?: return
            strokes.forEach { stroke ->
                if (stroke.shift) open.send(RfbMessages.keyInput(Keysym.SHIFT, down = true))
                open.send(RfbMessages.keyInput(stroke.keysym, down = true))
                open.send(RfbMessages.keyInput(stroke.keysym, down = false))
                if (stroke.shift) open.send(RfbMessages.keyInput(Keysym.SHIFT, down = false))
            }
        }

        private fun canSend() = mutableState.value.run { input && connected }

        private fun followPower() {
            powerJob?.cancel()
            powerJob =
                viewModelScope.launch {
                    computer.followPower(
                        timing,
                        keepAwake = true,
                        retryFirst = retryPower,
                        // Sem resposta na primeira vez, a tela segue e diz o que há; no meio da espera, o estado conhecido fica.
                        onFailure = { if (mutableState.value.power == ComputerPower.Checking) setPower(ComputerPower.Ready) },
                        onPower = {
                            retryPower = false
                            setPower(it)
                        },
                    )
                }
        }

        private fun setPower(power: ComputerPower) {
            mutableState.update { it.copy(power = power) }
            syncScreen()
        }

        private fun onNetwork(value: Boolean) {
            if (value == online) return
            online = value
            if (!value) {
                stopScreen()
                mutableState.update { it.copy(view = ScreenView.Offline) }
            } else {
                attempt = 0
                mutableState.update { it.copy(view = ScreenView.Lost) }
                syncScreen()
            }
        }

        /** A conexão da tela só existe com a página à vista, o computador ligado e rede. */
        private fun syncScreen() {
            if (!online) {
                mutableState.update { it.copy(view = ScreenView.Offline) }
                return
            }
            if (!visible || mutableState.value.power != ComputerPower.Ready) {
                if (screenJob != null) stopScreen()
                return
            }
            if (screenJob == null) screenJob = viewModelScope.launch { keepScreen() }
        }

        private fun stopScreen() {
            screenJob?.cancel()
            screenJob = null
            mutableState.update {
                it.copy(view = ScreenView.Connecting, control = ControlView(), input = false, framebuffer = null)
            }
        }

        private suspend fun keepScreen() {
            while (true) {
                try {
                    when (val screen = computer.screenState()) {
                        ScreenState.Starting -> {
                            show(ScreenView.Starting)
                            delay(timing.startingMs)
                            continue
                        }
                        is ScreenState.Unavailable -> {
                            show(ScreenView.Unavailable(screen.reason))
                            // Sem configuração não há o que esperar; nos outros casos o computador pode voltar.
                            if (screen.reason == UnavailableReason.NotConfigured) return
                            delay(timing.unavailableMs)
                            continue
                        }
                        // Quem reconecta continua lendo que a conexão caiu, até a tela voltar.
                        ScreenState.Ready -> if (mutableState.value.view != ScreenView.Lost) show(ScreenView.Connecting)
                    }
                    watch(computer.openScreen())
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    // Recusa, queda ou protocolo quebrado: tudo é conexão perdida, e nada disso vai para log.
                }
                show(ScreenView.Lost)
                delay(timing.lostMs[attempt.coerceAtMost(timing.lostMs.lastIndex)])
                attempt++
            }
        }

        private fun show(view: ScreenView) = mutableState.update { it.copy(view = view) }

        /** Uma conexão, do aperto de mão até cair. */
        private suspend fun watch(opened: ScreenLink) {
            link = opened
            mutableState.update { it.copy(control = ControlView(), input = false) }
            try {
                controlToken?.let { opened.send(ControlRequest.Resume(it)) }
                val chunks = Channel<ByteArray>(Channel.UNLIMITED)
                coroutineScope {
                    val decoding =
                        launch(Dispatchers.Default) {
                            RfbSession(chunks, opened::send).run(
                                onReady = { screen ->
                                    attempt = 0
                                    mutableState.update { it.copy(view = ScreenView.Connected, framebuffer = screen) }
                                },
                                onUpdate = { mutableState.update { it.copy(revision = it.revision + 1) } },
                            )
                        }
                    for (message in opened.incoming) {
                        when (message) {
                            is LinkMessage.Screen -> chunks.send(message.bytes)
                            is LinkMessage.Control -> receive(message.message)
                        }
                    }
                    decoding.cancel()
                }
            } finally {
                opened.close()
                if (link === opened) {
                    link = null
                    mutableState.update { it.copy(input = false) }
                }
            }
        }

        private fun receive(message: ControlMessage) {
            if (message.state == ControlState.Controlling) controlToken = message.token
            if (message.state == ControlState.Viewing) controlToken = null
            val reason = message.reason.takeIf { message.state == ControlState.Viewing }
            mutableState.update {
                it.copy(control = ControlView(message.state, reason), input = message.state == ControlState.Controlling)
            }
        }
    }
