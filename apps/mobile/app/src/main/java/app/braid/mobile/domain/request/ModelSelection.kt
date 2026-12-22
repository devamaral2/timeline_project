package app.braid.mobile.domain.request

/**
 * Quem atende o modelo (spec #434): o id de um provedor do catálogo do servidor (texto livre: o app não conhece a lista, quem
 * a diz é `GET /api/requests/model/options`). Os quatro que o app sabe nomear ficam como constantes: a API da Anthropic, a da
 * OpenAI, o OpenRouter e o Claude Code da máquina da API com a assinatura do Claude (ADR 0037, só em desenvolvimento).
 */
@JvmInline
value class ModelProvider(
    /** O id do contrato. */
    val code: String,
) {
    /** O nome do provedor na tela quando o servidor não manda o dele (`providerNames` do web); sem nome conhecido, o próprio id. */
    val label: String get() = KNOWN_LABELS[code] ?: code

    companion object {
        val Anthropic = ModelProvider("anthropic")
        val OpenAi = ModelProvider("openai")
        val OpenRouter = ModelProvider("openrouter")
        val ClaudeCode = ModelProvider("claude_code")

        private val KNOWN_LABELS =
            mapOf(
                Anthropic.code to "Anthropic",
                OpenAi.code to "OpenAI",
                OpenRouter.code to "OpenRouter",
                ClaudeCode.code to "Claude (assinatura)",
            )

        /** Só o id vazio não é um provedor: o catálogo é do servidor, e o app não recusa um que não conhece. */
        fun fromCodeOrNull(code: String?): ModelProvider? = code?.takeIf { it.isNotEmpty() }?.let(::ModelProvider)
    }
}

/** Quanto o modelo pensa; [label] é o texto da tela. */
enum class ModelEffort(
    val code: String,
    val label: String,
) {
    Low("low", "Baixo"),
    Medium("medium", "Médio"),
    High("high", "Alto"),
    Max("max", "Máximo"),
    ;

    companion object {
        fun fromCodeOrNull(code: String?): ModelEffort? = entries.firstOrNull { it.code == code }
    }
}

/** O que a pessoa escolheu para um pedido: o [model] é o id dele no provedor. */
data class ModelSelection(
    val provider: ModelProvider,
    val model: String,
    val effort: ModelEffort,
)

data class ModelOption(
    val id: String,
    /** O nome curto que o seletor mostra ("Sonnet 5.5"). */
    val name: String,
)

data class ModelProviderOption(
    val id: ModelProvider,
    /** "Anthropic", "OpenAI", "OpenRouter". */
    val name: String,
    val models: List<ModelOption>,
    /** O modelo que o seletor marca ao trocar para este provedor. */
    val defaultModel: String,
)

/**
 * `GET /api/requests/model/options`: os provedores que a pessoa pode usar agora, os modelos de cada um e a escolha padrão.
 * O [default] pode ser de um provedor que já não está na lista (a chave do padrão foi apagada ou recusada, ou o modelo saiu):
 * o servidor o manda em `unavailableDefault` e o app o trata como o padrão, para o pedido sair com ele e o servidor responder
 * o erro próprio, em vez de trocar de provedor em silêncio.
 */
data class ModelOptions(
    val providers: List<ModelProviderOption>,
    val efforts: List<ModelEffort>,
    val default: ModelSelection,
    /** O uso grátis da pessoa (spec #436), quando o ambiente o tem: o provedor `free` está em [providers] enquanto há saldo. */
    val free: FreeUsage? = null,
)
