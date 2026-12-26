package app.braid.mobile.domain.request

// O uso grátis (spec #436, tickets #493 e #494; porte de `lib/providers/free-usage.ts` do web, que as fixtures leem): o total
// único de pedidos grátis de cada pessoa e o que o seletor e o chat dizem dele. Quem manda
// em tudo é o servidor: o app só lê o que ele diz (`GET /api/ai/free-usage` e o `free` das opções do modelo).

/** O provedor que a escolha do uso grátis leva (`FREE_PROVIDER_ID`), distinto do OpenRouter com a chave da pessoa. */
val FREE_PROVIDER: ModelProvider = ModelProvider("free")

/**
 * O uso grátis de quem pergunta (`FreeUsageDto`):
 * - [Off]: este ambiente não tem o uso grátis;
 * - [Limited]: o total único da pessoa, [used] gastos de [limit]; [remaining] é zero quando acabou;
 * - [Unlimited]: a pessoa administra o app e não tem limite (o papel vem do auth, nunca do cliente).
 */
sealed interface FreeUsage {
    data object Off : FreeUsage

    data class Limited(
        val model: String,
        val used: Int,
        val limit: Int,
        val remaining: Int,
    ) : FreeUsage

    data class Unlimited(
        val model: String,
    ) : FreeUsage
}

/** O modelo que atende os pedidos grátis; `null` sem o uso grátis. */
val FreeUsage.modelId: String?
    get() =
        when (this) {
            FreeUsage.Off -> null
            is FreeUsage.Limited -> model
            is FreeUsage.Unlimited -> model
        }

/** Os textos do uso grátis, os mesmos de `FREE_USAGE_TEXTS` do web; o `FreeUsageFixturesTest` confere um por um. */
object FreeUsageTexts {
    const val ROW_UNLIMITED = "sem limite"

    /** O aviso do campo do chat sem nenhum provedor ligado e sem o grátis (o `GET /api/requests/model/options` responde 404). */
    const val CHAT_OFF =
        "Nenhum provedor de modelos está ligado. Salve a chave de um provedor em Configurações para usar o modelo no chat."

    /** O que o seletor do chat escreve ao lado do modelo grátis. */
    fun rowRemaining(remaining: Int): String = if (remaining == 1) "resta 1" else "restam $remaining"

    fun chatOffSpent(limit: Int): String =
        "Você já usou os seus $limit pedidos grátis e nenhum provedor está ligado. " +
            "Salve a chave de um provedor em Configurações para usar o modelo no chat."
}

/** O que o seletor escreve ao lado do modelo grátis ("restam 7"); `null` nos outros modelos. */
fun freeRowText(
    options: ModelOptions,
    provider: ModelProvider,
    model: String,
): String? {
    val free = options.free
    return when {
        provider != FREE_PROVIDER || free == null || free is FreeUsage.Off -> null
        free is FreeUsage.Unlimited -> FreeUsageTexts.ROW_UNLIMITED.takeIf { free.model == model }
        free is FreeUsage.Limited -> FreeUsageTexts.rowRemaining(free.remaining).takeIf { free.model == model }
        else -> null
    }
}

/** O aviso do chat sem nenhum provedor ligado: só fala do grátis quando ele acabou. [free] é o que o servidor disse, ou `null`. */
fun chatOffText(free: FreeUsage?): String =
    if (free is FreeUsage.Limited && free.remaining <= 0) FreeUsageTexts.chatOffSpent(free.limit) else FreeUsageTexts.CHAT_OFF
