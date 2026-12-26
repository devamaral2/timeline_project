package app.braid.mobile.domain.chat

/** A marca de quem atende por chave ou assinatura (o id do provedor no catálogo), quando o nome não é o mesmo. */
private val PROVIDER_MARKS =
    mapOf(
        "claude_code" to "claude",
        "opencode-go" to "opencode",
        "google" to "gemini",
        "xai" to "grok",
        "vercel-ai-gateway" to "vercel",
        "moonshotai" to "moonshot",
        "moonshotai-cn" to "moonshot",
        "minimax-cn" to "minimax",
        "ant-ling" to "ling",
    )

/** A marca de quem fez o modelo (a empresa das opções por empresa), quando não é a do provedor de mesmo id. */
private val COMPANY_MARKS =
    mapOf(
        "anthropic" to "claude",
        "moonshotai" to "moonshot-kimi",
        "z-ai" to "zai",
        "aion-labs" to "aion",
        "thinkingmachines" to "thinking",
        "prism-ml" to "prism",
        "meituan" to "longcat",
    )

/** A marca genérica ("+"), de quem não tem uma conhecida. */
const val GENERIC_MARK = "mais"

fun providerMarkId(
    providerId: String,
    known: Set<String>,
): String = PROVIDER_MARKS[providerId] ?: providerId.takeIf { it in known } ?: GENERIC_MARK

fun companyMarkId(
    companyId: String,
    known: Set<String>,
): String = COMPANY_MARKS[companyId] ?: providerMarkId(companyId, known)
