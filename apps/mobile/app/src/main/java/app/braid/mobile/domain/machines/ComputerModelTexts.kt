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
    const val HINT_INSTALL =
        "Rodam no seu computador e não cobram por pedido. " +
            "Na primeira vez, o Candeia instala nele um programa pequeno que roda os modelos."
    const val HINT_NO_MODELS = "O computador ainda não informou os modelos. Abra o app Candeia nele e atualize-o, se for preciso."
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

    /** O que o modelo pede do computador: o arquivo no disco e a memória. */
    fun needs(
        size: String,
        ram: Int,
    ): String = "$size GB no disco, $ram GB de RAM recomendados"

    fun statusDownloading(
        done: String,
        size: String,
        percent: Int,
    ): String = "Baixando $done de $size GB, $percent%"

    const val STATUS_READY = "Pronto para usar na conversa"

    const val DOWNLOAD = "Baixar"
    const val STOP = "Parar"
    const val CANCEL_REQUEST = "Cancelar"
    const val DELETE_MODEL = "Excluir"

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

    fun deleteLabel(
        name: String,
        machine: String?,
    ): String = "Excluir o $name${machine?.let { " do $it" }.orEmpty()}"

    /** Tirar da lista um modelo do Ollama que não está no disco. */
    fun dropLabel(
        name: String,
        machine: String?,
    ): String = "Tirar o $name da lista${machine?.let { " do $it" }.orEmpty()}"

    fun deleteQuestion(name: String): String = "Excluir o $name?"

    fun deleteWarning(
        size: String,
        machine: String,
    ): String = "Libera $size GB no disco do $machine. Para usar o modelo de novo, será preciso baixá-lo outra vez."

    const val DELETE_CONFIRM = "Excluir o modelo"
    const val DELETING = "Excluindo..."
    const val DELETE_FAILED = "Não foi possível enviar o pedido. O modelo continua no computador: tente de novo."

    /** O que o computador lê em até `MACHINE_HEARTBEAT_SECONDS` (1 minuto); o pedido vale `MACHINE_REQUEST_VALID_SECONDS` (24 horas). */
    const val REQUEST_DOWNLOAD_ON = "Pedido enviado. O computador o lê em até 1 minuto."
    const val REQUEST_DOWNLOAD_OFF =
        "Pedido enviado. O computador está desligado: ele o lê quando ligar, e o pedido vale por 24 horas."
    const val REQUEST_STOP_ON = "Pedido para parar enviado. O computador o lê em até 1 minuto."
    const val REQUEST_STOP_OFF =
        "Pedido para parar enviado. O computador está desligado: ele o lê quando ligar, e o pedido vale por 24 horas."
    const val REQUEST_DELETE_ON = "Pedido para excluir enviado. O computador o lê em até 1 minuto."
    const val REQUEST_DELETE_OFF =
        "Pedido para excluir enviado. O computador está desligado: ele o lê quando ligar, e o pedido vale por 24 horas."

    /** O modelo não cabe na memória livre do computador agora: o `does_not_fit` do relato e a recusa de baixar. */
    private const val DOES_NOT_FIT_NOW =
        "Este modelo não cabe na memória livre do computador agora. Feche outros programas e tente de novo."

    /** Por que o último pedido não andou e o que fazer, por `ModelFailure`. */
    fun failure(failure: ModelFailure): String =
        when (failure) {
            ModelFailure.NoSpace -> "Sem espaço no disco do computador. Libere espaço nele e peça de novo."
            ModelFailure.NeedsProgram ->
                "Falta o programa que roda o modelo, e instalá-lo pede o seu ok no computador. " +
                    "Abra o app lá, baixe o modelo e aprove a instalação."
            ModelFailure.DoesNotFit -> DOES_NOT_FIT_NOW
            ModelFailure.Failed -> "O download falhou. Confira a internet do computador e peça de novo."
            ModelFailure.InUse -> "O modelo está respondendo agora e não foi excluído. Espere a resposta terminar e peça de novo."
        }

    /** Os avisos do leitor de tela e as falhas do pedido pela API. */
    fun requested(name: String): String = "Pedido enviado: baixar o $name."

    fun stopRequested(name: String): String = "Pedido enviado: parar o $name."

    fun deleteRequested(name: String): String = "Pedido enviado: excluir o $name."

    const val REQUEST_FAILED = "Não foi possível enviar o pedido. Confira a internet e tente de novo."
    const val REQUEST_LIMIT = "Este computador já tem modelos demais na lista. Exclua um que você não usa e peça de novo."
    const val REQUEST_GONE = "Esse computador não tem mais esse modelo na lista dele. A lista foi atualizada."
    const val REQUEST_DOES_NOT_FIT = DOES_NOT_FIT_NOW

    /** Quando nenhum computador está ligado, o web oferece pôr o programa dos modelos neste: o celular não o instala. */
    const val INSTALL_OFFER = "Nenhum computador ligado agora."
    const val INSTALL_SYSTEMS = "Por enquanto, só em Linux de 64 bits."

    /**
     * Onde o web abre a janela de instalar (o botão "Baixar" sem computador, "Instalar neste computador" e "Adicionar este
     * computador"), o Android só diz onde instalar: o programa se instala no navegador do computador. Não é texto do web.
     */
    const val INSTALL_ELSEWHERE =
        "O celular não instala o programa dos modelos. Abra o Candeia no navegador do seu computador, " +
            "em Provedores, e instale o programa por lá. $INSTALL_SYSTEMS"

    /** A busca de outros modelos na biblioteca do Ollama. */
    const val OLLAMA_SEARCH = "Procurar outros modelos no Ollama"
    const val OLLAMA_PLACEHOLDER = "Nome ou assunto, em inglês"
    const val OLLAMA_CLEAR = "Limpar a busca no Ollama"
    const val OLLAMA_RESULTS = "Modelos do Ollama"
    const val OLLAMA_SEARCHING = "Procurando..."
    const val OLLAMA_NONE = "O Ollama não tem modelo com essas palavras."
    const val OLLAMA_UNAVAILABLE = "A busca no Ollama não respondeu. Tente de novo em instantes."
    const val OLLAMA_MODEL_NOT_FOUND = "O Ollama não tem mais esse modelo."
    const val OLLAMA_MODEL_NOT_SUPPORTED = "Esse modelo do Ollama não roda no computador por aqui. Escolha outra versão."
    const val OLLAMA_LOADING_VERSIONS = "Lendo as versões..."
    const val OLLAMA_NO_VERSIONS = "Este modelo não tem versão que rode no computador."

    /** Com mais de um computador, em qual baixar. */
    const val OLLAMA_TARGET = "Baixar no"

    fun ollamaSizes(sizes: String): String = "Versões $sizes"

    fun ollamaDownloads(count: String): String = "$count downloads"

    fun ollamaVersionsOf(name: String): String = "Versões do $name"

    fun ollamaMore(count: Int): String = "Mostrar as outras $count versões"

    /** A busca ou a leitura das versões que falhou: só `ollama_model_not_found` tem texto próprio, o resto é o Ollama que não respondeu. */
    fun ollamaReadError(code: String?): String = if (code == "ollama_model_not_found") OLLAMA_MODEL_NOT_FOUND else OLLAMA_UNAVAILABLE

    /** O que dizer de uma recusa do Ollama ao pedir um download, pelo `code` da API; qualquer outro código é o Ollama que não respondeu. */
    fun ollamaError(code: String?): String =
        when (code) {
            "ollama_model_not_found" -> OLLAMA_MODEL_NOT_FOUND
            "ollama_model_not_supported" -> OLLAMA_MODEL_NOT_SUPPORTED
            else -> OLLAMA_UNAVAILABLE
        }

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
        "Estes modelos rodam no seu computador. Baixe um em Provedores, em Modelos no computador, " +
            "e ele passa a aparecer aqui para escolher."
    const val PICKER_OFFLINE = "Desligado: ligue o computador para usar este modelo."
    const val PICKER_TO_INSTALL = "para baixar"

    fun pickerDownloading(percent: Int): String = "baixando, $percent%"

    fun pickerDetail(
        size: String,
        machine: String?,
        off: Boolean,
        state: String?,
    ): String = "$size GB${machine?.let { ", no $it" }.orEmpty()}${if (off) ", desligado" else ""}${state?.let { ", $it" }.orEmpty()}"
}
