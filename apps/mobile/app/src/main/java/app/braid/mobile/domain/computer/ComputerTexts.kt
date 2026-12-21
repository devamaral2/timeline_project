package app.braid.mobile.domain.computer

/** Os textos da tela do computador e da conversa sobre ele: os do web (`lib/computer/texts.ts`), conferidos por fixture. */
object ComputerTexts {
    const val TITLE = "Computador"
    const val SETTINGS_HINT = "A tela do computador do agente, ao vivo"
    const val EYEBROW = "Agente"
    const val INTRO =
        "O computador onde o agente navega e trabalha quando você pede. Aqui você acompanha a tela dele e, quando precisar " +
            "(um login, por exemplo), assume o controle."
    const val CONNECTING = "Conectando ao seu computador…"
    const val CONNECTED = "Ao vivo."
    const val LOST = "A conexão com o computador caiu. Tentando de novo…"
    const val OFFLINE = "Você está sem internet. A tela volta quando a conexão voltar."
    const val STARTING = "Seu computador está ligando. A tela aparece em instantes."
    const val UNAVAILABLE_UNREACHABLE =
        "Não há computador disponível agora. O seu não respondeu: ele pode estar desligado. A página tenta de novo sozinha."
    const val UNAVAILABLE_LOCAL_MODE =
        "Não há computador disponível: no modo local o computador não tem tela, o agente trabalha na máquina de quem roda o app."
    const val UNAVAILABLE_NOT_CONFIGURED = "Não há computador disponível: esta instalação não tem computador para o agente."
    const val START_FAILED = "Seu computador não ligou."
    const val WAITING_FOR_SLOT = "O seu liga assim que um deles dormir."
    const val RETRY = "Tentar de novo"
    const val TAKE = "Assumir o controle"
    const val CANCEL_TAKE = "Cancelar"
    const val RELEASE = "Devolver ao agente"
    const val CONTROL_VIEWING = "Ao vivo. É só para ver: toque em Assumir para usar o mouse e o teclado."
    const val CONTROL_WAITING = "Esperando o agente terminar a ação em andamento…"
    const val CONTROLLING = "Você está no controle. O agente espera até você devolver."
    const val CONTROL_TAKEN = "Outra aba assumiu o controle. Aqui é só para ver."
    const val CONTROL_EXPIRED = "O controle voltou para o agente."
    const val NOTICE_WAKING = "O computador está ligando…"
    const val NOTICE_RUN_RESUMES = "A execução segue sozinha quando um deles dormir."
    const val NOTICE_START_FAILED = "O computador não ligou, e a resposta seguiu sem ele."
    const val NOTICE_RETRY_FAILED = "O computador não ligou."
    const val NOTICE_RETRY_READY = "O computador ligou. Peça de novo para o agente usá-lo."
    const val SHORTCUT = "O agente está usando o computador: ver a tela"
    const val SHORTCUT_WAITING = "O agente está esperando você devolver a tela: abrir a tela"

    /** Só do app: no celular o teclado não abre ao tocar numa imagem. */
    const val KEYBOARD = "Teclado"

    fun waiting(
        awake: Int?,
        max: Int?,
    ): String =
        if (awake == null || max == null) {
            "Esperando vaga para ligar o computador."
        } else {
            "Esperando vaga: $awake de $max computadores ligados."
        }

    fun control(control: ControlView): String =
        when (control.state) {
            ControlState.Waiting -> CONTROL_WAITING
            ControlState.Controlling -> CONTROLLING
            ControlState.Viewing ->
                when (control.reason) {
                    ControlReason.Taken -> CONTROL_TAKEN
                    ControlReason.Expired -> CONTROL_EXPIRED
                    ControlReason.Released, null -> CONTROL_VIEWING
                }
        }

    private fun view(view: ScreenView): String =
        when (view) {
            ScreenView.Connecting -> CONNECTING
            ScreenView.Connected -> CONNECTED
            ScreenView.Lost -> LOST
            ScreenView.Offline -> OFFLINE
            ScreenView.Starting -> STARTING
            is ScreenView.Unavailable ->
                when (view.reason) {
                    UnavailableReason.Unreachable -> UNAVAILABLE_UNREACHABLE
                    UnavailableReason.LocalMode -> UNAVAILABLE_LOCAL_MODE
                    UnavailableReason.NotConfigured -> UNAVAILABLE_NOT_CONFIGURED
                }
        }

    /** A linha de estado da página: o computador que liga vem antes da tela. */
    fun status(
        power: ComputerPower,
        view: ScreenView,
        control: ControlView,
    ): String =
        when (power) {
            ComputerPower.Waking -> STARTING
            is ComputerPower.Waiting -> "${waiting(power.awake, power.max)} $WAITING_FOR_SLOT"
            ComputerPower.Failed -> START_FAILED
            ComputerPower.Checking, ComputerPower.Ready -> if (view == ScreenView.Connected) control(control) else view(view)
        }
}
