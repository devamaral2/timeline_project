package app.braid.mobile.domain.accesskey

// Port de `mcpSetups` de `@repo/contracts/access-key`: o que se copia é igual ao web, caractere por caractere.

/** O que fica no lugar da chave na configuração depois da criação: a chave inteira não volta. */
const val MCP_KEY_PLACEHOLDER = "COLE_SUA_CHAVE_AQUI"

private const val MCP_PATH = "/mcp"
private const val AUTH_HOST_PREFIX = "https://auth."
private const val API_HOST_PREFIX = "https://api."

/** O endereço público do MCP desta instalação. */
data class McpAddress(
    val url: String,
)

/**
 * O endereço do MCP que o web desta instalação mostra (`MCP_PUBLIC_URL`). O app só conhece o do Auth, que é quem serve o
 * MCP: em produção o web o publica no host `api.` do mesmo domínio (`ops/production/apps.template.yaml`), e em
 * desenvolvimento no próprio Auth. [configured] é o do build (`MOBILE_MCP_PUBLIC_URL`), para uma instalação que use outro.
 */
fun mcpPublicUrl(
    authBaseUrl: String,
    configured: String = "",
): String {
    if (configured.isNotBlank()) return configured
    val base = authBaseUrl.trimEnd('/')
    val public = if (base.startsWith(AUTH_HOST_PREFIX)) API_HOST_PREFIX + base.removePrefix(AUTH_HOST_PREFIX) else base
    return public + MCP_PATH
}

data class McpSetup(
    val id: String,
    /** O nome do agente, na tela. */
    val title: String,
    /** Onde a pessoa cola o bloco. */
    val instruction: String,
    /** O que o botão de copiar leva. */
    val text: String,
)

/** A configuração pronta do MCP para cada agente, na ordem da tela. [key] `null` põe o espaço reservado. */
fun mcpSetups(
    mcpUrl: String,
    key: String?,
): List<McpSetup> {
    val authorization = "Bearer ${key ?: MCP_KEY_PLACEHOLDER}"
    return listOf(
        McpSetup(
            id = "claude-code",
            title = "Claude Code",
            instruction =
                "Cole no terminal e aperte Enter. Se já existir um “braid”, apague antes com: " +
                    "claude mcp remove --scope user braid",
            text = "claude mcp add --transport http --scope user braid $mcpUrl --header 'Authorization: $authorization'",
        ),
        McpSetup(
            id = "codex",
            title = "Codex",
            instruction =
                "Cole no fim do arquivo ~/.codex/config.toml e abra o Codex de novo. Se já existir [mcp_servers.braid], " +
                    "troque o bloco antigo por este.",
            text = "[mcp_servers.braid]\nurl = \"$mcpUrl\"\nhttp_headers = { Authorization = \"$authorization\" }",
        ),
        McpSetup(
            id = "other",
            title = "Outro agente",
            instruction = "No seu agente, adicione um servidor MCP com este endereço, este transporte e este cabeçalho.",
            text = "Endereço: $mcpUrl\nTransporte: Streamable HTTP\nCabeçalho: Authorization: $authorization",
        ),
    )
}
