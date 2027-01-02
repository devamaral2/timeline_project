package app.braid.mobile.domain.agents

/*
 * As cinco permissões da ficha (ADR 0109): uma leitura do acesso e dos recursos ligados. São `AGENT_PERMISSIONS`, `permissionsOf` e
 * `withPermission` de `@repo/contracts` (agent-features), conferidas pelas fixtures `person-agent-rules`.
 */

/** O que a pessoa liga ou desliga em "O que pode usar", na ordem da ficha. */
enum class AgentPermission(
    val code: String,
    val label: String,
    val hint: String,
    /** Os recursos que precisam dela; o navegador precisa de duas. */
    val features: Set<String>,
) {
    Write(
        "write",
        "Criar e editar itens do app",
        "Tarefas, artefatos, séries e projetos. Para editar, precisa também de Consultar",
        setOf("app.tasks", "app.artifacts", "app.recurrences", "app.projects", "app.types"),
    ),
    Delete(
        "delete",
        "Apagar itens do app",
        "Tarefas, artefatos e séries. Não dá para desfazer; precisa também de Consultar",
        setOf("app.delete"),
    ),
    Read("read", "Consultar itens do app", "Vê o que está guardado", setOf("app.read")),
    Internet(
        "internet",
        "Consultar a internet",
        "Pesquisa e lê páginas",
        setOf(
            "web.read",
            "web.helper",
            "computer.browser",
            "mcp.exa",
            "mcp.context7",
            "mcp.firecrawl",
            "mcp.github",
            "mcp.ai-memory",
            "skill.web-research",
        ),
    ),
    Files(
        "files",
        "Arquivos do container",
        "Lê e muda arquivos e roda comandos no computador do agente",
        setOf("computer.read", "computer.write", "computer.terminal", "computer.browser", "computer.desktop"),
    ),
}

/** O que nunca vem ligado: só a pessoa liga. */
val OPT_IN_FEATURES: Set<String> = setOf("app.delete")

/** Os recursos que são uma permissão inteira: a ficha não os repete entre os interruptores de baixo. */
val PERMISSION_ONLY_FEATURES: Set<String> = setOf("app.read", "app.delete")

private val SKILL_FEATURES: Set<String> = AGENT_FEATURES.filter { it.group in FeatureTab.Skills.groups }.map { it.id }.toSet()

/** A permissão que segura cada acesso: só desligá-la o baixa. */
private val LEVEL_PERMISSION =
    mapOf(AgentAccess.AppWebAndCode to AgentPermission.Files, AgentAccess.AppAndWeb to AgentPermission.Internet)

/** As ligadas: aquelas de que algum recurso ligado precisa. Uma skill é só texto e não conta. */
fun permissionsOf(draft: AgentDraft): List<AgentPermission> {
    val on = enabledFeatures(draft.access, draft.features) - SKILL_FEATURES
    return AgentPermission.entries.filter { permission -> on.any { it in permission.features } }
}

/**
 * Liga ou desliga uma permissão. Ligar traz tudo o que ela libera; desligar tira tudo o que precisa dela. O resto fica como a
 * pessoa deixou, e o que só o acesso novo oferece chega ligado. O acesso não cai por causa de outra permissão: quem desligou um por um
 * os recursos do computador continua com as skills de código e o GitHub.
 */
fun withPermission(
    draft: AgentDraft,
    permission: AgentPermission,
    on: Boolean,
): AgentDraft {
    val others = permissionsOf(draft) - permission
    val permissions = if (on) others + permission else others
    val needed =
        when {
            AgentPermission.Files in permissions -> AgentAccess.AppWebAndCode
            AgentPermission.Internet in permissions -> AgentAccess.AppAndWeb
            else -> AgentAccess.AppOnly
        }
    val lowers = !on && permission == LEVEL_PERMISSION[draft.access]
    val access = if (lowers) needed else maxOf(needed, draft.access)
    val blocked = (AgentPermission.entries - permissions.toSet()).flatMap { it.features }.toSet()
    val before = featuresOf(draft.access)
    val current = enabledFeatures(draft.access, draft.features)
    val kept = featuresOf(access).filter { it !in blocked && (it in permission.features || it in current || it !in before) }
    return draft.copy(access = access, features = storedFeatures(access, kept))
}
