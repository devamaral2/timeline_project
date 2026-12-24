package app.braid.mobile.domain.machines

/**
 * Os textos dos modelos que o computador roda (spec #524, ticket #533), os de `lib/machines/model-texts.ts` do web: a linha
 * "Modelos no computador" da página Modelos e agentes e o grupo "No seu computador" do seletor. O `ComputerModelsContractTest`
 * confere um por um contra a fixture `machines-models-texts`.
 */
object ComputerModelTexts {
    /** O nome da linha, que a busca também acha. */
    const val TITLE = "Modelos no computador"

    /** Palavras que a busca acha na linha, além do nome dela e dos modelos. */
    const val SEARCH_WORDS = "local baixar"

    /** Sem modelo pronto nem baixando: o que a linha diz ao lado do nome. */
    const val BADGE_IDLE = "Baixe e rode no seu computador"
    const val BADGE_IDLE_SPENT = "Com o app no computador"
    const val BADGE_OFF = "Computador desligado"

    fun badgeReady(
        count: Int,
        name: String,
    ): String = if (count == 1) name else "$count prontos"

    fun badgeDownloading(
        percent: Int,
        count: Int,
    ): String = if (count == 1) "Baixando $percent%" else "Baixando $count modelos"

    /** A nota de cima da linha aberta. */
    const val NOTE_INSTALL = "Instale o app no seu computador e entre com a mesma conta. Depois, escolha aqui o que baixar."
    const val NOTE_NO_MODELS = "O app do computador ainda não informou os modelos. Abra o app e atualize-o, se for preciso."
    const val NOTE_MANY = "Rodam nos seus computadores e não cobram por pedido."

    fun noteOne(machine: String): String = "Rodam no $machine e não cobram por pedido."

    /** O cabeçalho de cada computador dentro da linha. */
    const val MACHINE_ON = "ligado"

    fun machineOff(seen: String): String = "desligado, $seen"

    fun machineHeading(
        machine: String,
        status: String,
    ): String = "$machine, $status"

    fun machineModels(machine: String): String = "Modelos no $machine"

    fun gb(size: String): String = "$size GB"

    fun statusAvailable(
        size: String,
        fit: String,
    ): String = "$size GB, $fit"

    fun statusDownloading(
        done: String,
        size: String,
        percent: Int,
    ): String = "Baixando $done de $size GB, $percent%"

    fun statusReady(size: String): String = "$size GB, pronto"

    const val DOWNLOAD = "Baixar"
    const val STOP = "Parar"
    const val CANCEL_REQUEST = "Cancelar"

    fun downloadLabel(
        name: String,
        size: String,
        machine: String?,
    ): String = "Baixar o $name, $size GB${machine?.let { ", no $it" }.orEmpty()}"

    fun stopLabel(
        name: String,
        machine: String?,
    ): String = "Parar de baixar o $name${machine?.let { " no $it" }.orEmpty()}"

    fun cancelLabel(
        name: String,
        machine: String?,
    ): String = "Cancelar o pedido de baixar o $name${machine?.let { " no $it" }.orEmpty()}"

    /** O que o computador lê em até `MACHINE_HEARTBEAT_SECONDS` (1 minuto); o pedido vale `MACHINE_REQUEST_VALID_SECONDS` (24 horas). */
    const val REQUEST_DOWNLOAD_ON = "Pedido enviado. O computador o lê em até 1 minuto."
    const val REQUEST_DOWNLOAD_OFF =
        "Pedido enviado. O computador está desligado: ele o lê quando ligar, e o pedido vale por 24 horas."
    const val REQUEST_STOP_ON = "Pedido para parar enviado. O computador o lê em até 1 minuto."
    const val REQUEST_STOP_OFF =
        "Pedido para parar enviado. O computador está desligado: ele o lê quando ligar, e o pedido vale por 24 horas."

    /** Por que o último pedido não andou e o que fazer, por `ModelFailure`. */
    fun failure(failure: ModelFailure): String =
        when (failure) {
            ModelFailure.NoSpace -> "Sem espaço no disco do computador. Libere espaço nele e peça de novo."
            ModelFailure.NeedsProgram ->
                "Falta o programa que roda o modelo, e instalá-lo pede o seu ok no computador. " +
                    "Abra o app lá, baixe o modelo e aprove a instalação."
            ModelFailure.DoesNotFit -> "Este modelo não cabe neste computador."
            ModelFailure.Failed -> "O download falhou. Confira a internet do computador e peça de novo."
        }

    /** Os avisos do leitor de tela e as falhas do pedido pela API. */
    fun requested(name: String): String = "Pedido enviado: baixar o $name."

    fun stopRequested(name: String): String = "Pedido enviado: parar o $name."

    const val REQUEST_FAILED = "Não foi possível enviar o pedido. Confira a internet e tente de novo."
    const val REQUEST_GONE = "Esse computador não tem mais esse modelo na lista dele. A lista foi atualizada."
    const val REQUEST_DOES_NOT_FIT = "Este modelo não cabe neste computador."

    /** O grupo do seletor de modelo: os do computador aparecem, e a conversa com eles é no app. */
    const val PICKER_TITLE = "No seu computador"
    const val PICKER_STRIP = "Computador"
    const val PICKER_EXPLANATION =
        "A conversa com os modelos do computador é no app do computador. Aqui eles aparecem para você saber o que há lá."

    fun pickerDetail(
        size: String,
        machine: String?,
        off: Boolean,
    ): String = "$size GB${machine?.let { ", no $it" }.orEmpty()}${if (off) ", desligado" else ""}"
}
