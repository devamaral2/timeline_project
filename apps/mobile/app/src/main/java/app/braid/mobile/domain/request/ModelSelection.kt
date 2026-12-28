package app.braid.mobile.domain.request

/** O começo do id de todo provedor que a pessoa acrescentou em Conexões (ADR 0098). */
private const val CUSTOM_PROVIDER_PREFIX = "custom-"

/** Como uma execução antiga mostra quem respondeu, quando só guardou o id (`CUSTOM_PROVIDER_LABEL` do contrato). */
const val CUSTOM_PROVIDER_LABEL = "Provedor seu, de Conexões"

fun isCustomProviderId(id: String): Boolean = id.startsWith(CUSTOM_PROVIDER_PREFIX)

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
    val label: String get() = KNOWN_LABELS[code] ?: if (isCustomProviderId(code)) CUSTOM_PROVIDER_LABEL else code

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
                ClaudeCode.code to "Claude (local)",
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
    None("none", "Nenhum"),
    Minimal("minimal", "Mínimo"),
    Low("low", "Baixo"),
    Medium("medium", "Médio"),
    High("high", "Alto"),
    XHigh("xhigh", "Alto extra"),
    Max("max", "Máximo"),
    ;

    companion object {
        fun fromCodeOrNull(code: String?): ModelEffort? = entries.firstOrNull { it.code == code }
    }
}

/**
 * O nível que vale num modelo para o nível pedido (`effectiveEffort` do contrato): ele mesmo, senão o maior abaixo dele que o
 * modelo aceita, senão o menor. `none` só sai quando é pedido ou é o único. Lista vazia: o pedido fica como veio.
 */
fun effectiveEffort(
    requested: ModelEffort,
    accepted: List<ModelEffort>,
): ModelEffort {
    if (accepted.isEmpty() || requested in accepted) return requested
    val ordered = accepted.sorted()
    val thinking = ordered.filter { it != ModelEffort.None }
    if (requested == ModelEffort.None || thinking.isEmpty()) return ordered.first()
    return thinking.lastOrNull { it < requested } ?: thinking.first()
}

/** O que a pessoa escolheu para um pedido: o [model] é o id dele no provedor. */
data class ModelSelection(
    val provider: ModelProvider,
    val model: String,
    val effort: ModelEffort,
    /** O Modo rápido e o Ultracode, só onde a conexão os tem (hoje o Claude local). */
    val fast: Boolean = false,
    val ultracode: Boolean = false,
)

/** Uma conexão da pessoa para um modelo: por qual provedor, com que id nele e o que ali se pode escolher. */
data class ModelConnection(
    val provider: ModelProvider,
    /** "Anthropic", "OpenRouter", "Claude (local)". */
    val name: String,
    val model: String,
    val efforts: List<ModelEffort>,
    val fast: Boolean,
    val ultracode: Boolean,
    /** Este é o modelo padrão do provedor, o que um comando de provedor (`/claude`, `/openai`, `/openrouter`) escolhe. */
    val providerDefault: Boolean = false,
)

/** Um modelo, uma vez só, com as conexões que a pessoa tem para ele. */
data class CompanyModel(
    val id: String,
    val name: String,
    val connections: List<ModelConnection>,
)

data class ModelCompany(
    val id: String,
    val name: String,
    val models: List<CompanyModel>,
)

/** A conexão de uma escolha (provedor e id), se ela está nas opções. */
fun List<ModelCompany>.connectionOf(selection: ModelSelection): ModelConnection? =
    firstNotNullOfOrNull { company ->
        company.models.firstNotNullOfOrNull { model ->
            model.connections.firstOrNull { it.provider == selection.provider && it.model == selection.model }
        }
    }

/**
 * A escolha como ela vai no pedido (`effectiveSelection` do contrato): o nível efetivo no modelo e só as chaves que a conexão
 * tem. O nível pedido segue guardado por quem chama. Sem a conexão nas opções, a escolha vai como está.
 */
fun effectiveSelection(
    selection: ModelSelection,
    companies: List<ModelCompany>,
): ModelSelection {
    val connection = companies.connectionOf(selection) ?: return selection
    return selection.copy(
        effort = effectiveEffort(selection.effort, connection.efforts),
        fast = selection.fast && connection.fast,
        ultracode = selection.ultracode && connection.ultracode,
    )
}

/**
 * `GET /api/requests/model/options`: os modelos que os provedores da pessoa oferecem, por empresa, e a escolha padrão.
 * O [default] pode ser de um provedor que já não está na lista (a chave do padrão foi apagada ou recusada, ou o modelo saiu):
 * o servidor o manda em `unavailableDefault` e o app o trata como o padrão, para o pedido sair com ele e o servidor responder
 * o erro próprio, em vez de trocar de provedor em silêncio.
 */
data class ModelOptions(
    /** Cada modelo uma vez, com as conexões da pessoa e o que se pode escolher em cada. */
    val companies: List<ModelCompany>,
    val default: ModelSelection,
    /** O uso grátis da pessoa (spec #436), quando o ambiente o tem: há conexão `free` em [companies] enquanto há saldo. */
    val free: FreeUsage? = null,
)
