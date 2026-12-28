package app.braid.mobile.domain.machines

/**
 * Os textos dos computadores da pessoa, os de `lib/machines/texts.ts` do web; o `MachinesContractTest` confere um por um. O
 * nome e o comando de cada programa estão em [MachineProgram], e o de cada estado em [MachineProgramState].
 */
object MachineTexts {
    const val READY = "Pronto"

    /** O Claude Code do computador onde o próprio app roda (ADR 0037), que não depende do app do computador. */
    const val WAY_HOST = "Com a sua conta, no computador que roda este app"
    const val COPY = "Copiar"
    const val COPIED = "Copiado"

    const val TITLE = "Computadores"
    const val LOADING = "Carregando os computadores..."
    const val FAILED = "Não foi possível ler os computadores. Confira a internet e tente de novo."
    const val RETRY = "Tentar de novo"

    /**
     * Sem computador. O web diz "Adicione este, para rodar modelos nele" e tem o botão; o celular não se adiciona, então o texto é
     * o do Android (`docs/mobile-parity.md`) e logo abaixo vem [ComputerModelTexts.INSTALL_ELSEWHERE].
     */
    const val EMPTY = "Nenhum computador por aqui. Entre com a mesma conta no app Candeia do seu computador: ele aparece aqui sozinho."
    const val LIST_LABEL = "Computadores"
    const val ONLINE = "Ligado"

    const val REMOVE = "Remover"
    const val REMOVE_WARNING =
        "O programa dos modelos instalado pelo navegador para de funcionar nele. " +
            "Já o app Candeia aberto com a sua conta volta à lista no próximo sinal: para parar, saia da conta no app."
    const val CONFIRM_REMOVE = "Remover o computador"
    const val REMOVING = "Removendo..."
    const val REMOVE_FAILED = "Não foi possível remover o computador. Ele continua na lista: tente de novo."

    /** "visto há ...": o último sinal de um computador desligado. */
    const val SEEN_NOW = "visto agora há pouco"

    private val SYSTEMS = mapOf("linux" to "Linux", "macos" to "macOS", "windows" to "Windows")

    fun os(code: String): String = SYSTEMS[code] ?: code

    fun wayReady(machine: String): String = "No $machine, conectado agora"

    fun waySignedOut(machine: String): String = "No $machine, entre na conta pelo terminal"

    fun wayMissing(machine: String): String = "Não instalado no $machine"

    fun wayOff(
        machine: String,
        seen: String,
    ): String = "No $machine, desligado, $seen"

    fun copyLabel(command: String): String = "Copiar o comando $command"

    fun offline(seen: String): String = "Desligado, $seen"

    fun appVersion(version: String): String = "App $version"

    fun programLine(
        name: String,
        state: String,
    ): String = "$name: $state"

    fun removeLabel(machine: String): String = "Remover o computador $machine"

    fun removeQuestion(machine: String): String = "Remover $machine da lista?"

    fun removed(machine: String): String = "$machine saiu da lista."

    fun seenMinutes(minutes: Long): String = "visto há $minutes min"

    fun seenHours(hours: Long): String = "visto há $hours h"

    fun seenDays(days: Long): String = "visto há $days ${if (days == 1L) "dia" else "dias"}"
}
