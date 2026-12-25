package app.braid.mobile.domain.machines

/**
 * Os textos dos modelos que o computador roda (spec #524, ticket #533), os de `lib/machines/model-texts.ts` do web: a linha
 * "Modelos no computador" da página Provedores e o grupo "No seu computador" do seletor. O `ComputerModelsContractTest`
 * confere um por um contra a fixture `machines-models-texts`.
 */
object ComputerModelTexts {
    /** O nome da linha, que a busca também acha. */
    const val TITLE = "Modelos no computador"

    /** Palavras que a busca acha na linha, além do nome dela e dos modelos. */
    const val SEARCH_WORDS = "local baixar"

    /** Sem modelo pronto nem baixando: o que a linha diz ao lado do nome. */
    const val BADGE_IDLE = "Baixe e rode no seu computador"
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
    const val HINT_INSTALL = "Instale o app no seu computador e entre com a mesma conta. Depois, escolha aqui o que baixar."
    const val HINT_NO_MODELS = "O app do computador ainda não informou os modelos. Abra o app e atualize-o, se for preciso."
    const val HINT_MANY = "Rodam nos seus computadores e não cobram por pedido."

    fun hintOne(machine: String): String = "Rodam no $machine e não cobram por pedido."

    /** O cabeçalho de cada computador dentro da linha. */
    const val MACHINE_ON = "ligado"

    fun machineOff(seen: String): String = "desligado, $seen"

    fun machineHeading(
        machine: String,
        status: String,
    ): String = "$machine, $status"

    /** A lista do catálogo, antes de existir computador com modelos. */
    const val CATALOG_MODELS = "Modelos para baixar"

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

    /** "Baixar" sem nenhum computador que o receba. */
    const val REQUEST_NEEDS_APP =
        "Para baixar, abra o app Candeia no seu computador com a mesma conta. Ele aparece aqui sozinho, e aí é só clicar em Baixar."
    const val REQUEST_GONE = "Esse computador não tem mais esse modelo na lista dele. A lista foi atualizada."
    const val REQUEST_DOES_NOT_FIT = "Este modelo não cabe neste computador."

    /** O grupo do seletor de modelo: os do computador, que a conversa pode usar. */
    const val PICKER_TITLE = "No seu computador"
    const val PICKER_STRIP = "Computador"

    /** Onde o modelo do computador não se escolhe (o padrão, os agentes): a conversa é quem o escolhe. */
    const val PICKER_EXPLANATION =
        "Escolha estes modelos na conversa: a mensagem vai ao seu computador e a resposta volta aqui. " +
            "Neste lugar eles só aparecem, para você saber o que há lá."

    /** Na conversa: a mensagem vai até o computador, que roda o modelo. */
    const val PICKER_CHOOSABLE =
        "Estes modelos rodam no seu computador: a mensagem vai até ele e a resposta volta aqui. Só texto, sem arquivos nem ferramentas."

    /** Quando há modelo que ainda não está no computador. */
    const val PICKER_INSTALL = "Os que ainda não estão instalados se baixam em Provedores, em Modelos no computador."

    /** Sem nenhum computador com modelos: a aba mostra o que dá para instalar. */
    const val PICKER_NEEDS_APP =
        "Estes modelos rodam no seu computador. Instale o app Candeia nele, entre com a mesma conta e baixe um modelo em Provedores, " +
            "em Modelos no computador."
    const val PICKER_OFFLINE = "Desligado: abra o app Candeia nele para usar este modelo."
    const val PICKER_TO_INSTALL = "para baixar"

    fun pickerDownloading(percent: Int): String = "baixando, $percent%"

    fun pickerDetail(
        size: String,
        machine: String?,
        off: Boolean,
        state: String?,
    ): String = "$size GB${machine?.let { ", no $it" }.orEmpty()}${if (off) ", desligado" else ""}${state?.let { ", $it" }.orEmpty()}"
}
