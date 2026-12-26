package app.braid.mobile.domain.agents

/*
 * O que um agente pode usar, na ficha (ADR 0095): os recursos de cada acesso, em grupos, e os programas do terminal. São as regras
 * de `lib/person-agents/features.ts` e a lista de `@repo/contracts` (agent-features), conferidas pelas fixtures `person-agent-rules`.
 */

/** Os grupos, na ordem da ficha; a nota diz o que a pessoa precisa saber antes de mexer. */
enum class FeatureGroup(
    val code: String,
    val label: String,
    val warning: String? = null,
) {
    App("app", "App"),
    Internet("internet", "Internet"),
    Tools("tools", "Ferramentas e MCP", "Exa, Firecrawl, GitHub e ai-memory também precisam da sua chave em Provedores."),
    Skills("skills", "Skills"),
    Computer("computer", "Computador"),
    Commands("commands", "Comandos do chat", "Vale o agente que respondeu por último na conversa."),
}

data class AgentFeature(
    val id: String,
    val group: FeatureGroup,
    /** O menor acesso que o oferece. */
    val from: AgentAccess,
    val label: String,
    val hint: String,
)

val AGENT_FEATURES: List<AgentFeature> =
    listOf(
        AgentFeature("app.read", FeatureGroup.App, AgentAccess.AppOnly, "Ver o que está guardado", "Tarefas, artefatos, séries e projetos"),
        AgentFeature("app.tasks", FeatureGroup.App, AgentAccess.AppOnly, "Criar e editar tarefas", "Também conclui e muda o horário"),
        AgentFeature(
            "app.artifacts",
            FeatureGroup.App,
            AgentAccess.AppOnly,
            "Criar e editar artefatos",
            "Notas, sono, treino e conversas resumidas",
        ),
        AgentFeature("app.recurrences", FeatureGroup.App, AgentAccess.AppOnly, "Criar e editar séries", "O que se repete na agenda"),
        AgentFeature("app.projects", FeatureGroup.App, AgentAccess.AppOnly, "Criar projetos", "Um projeto novo quando o pedido pede"),
        AgentFeature("app.types", FeatureGroup.App, AgentAccess.AppOnly, "Tipos de artefato seus", "Cria, muda e registra nos seus tipos"),
        AgentFeature("app.schedule", FeatureGroup.App, AgentAccess.AppOnly, "Agendar tarefas do agente", "Você ainda confirma cada uma"),
        AgentFeature("app.places", FeatureGroup.App, AgentAccess.AppOnly, "Buscar lugares no mapa", "Endereços para uma tarefa"),
        AgentFeature(
            "app.conversation",
            FeatureGroup.App,
            AgentAccess.AppOnly,
            "Organizar a conversa",
            "Põe num projeto ou manda para revisão",
        ),
        AgentFeature("app.ask", FeatureGroup.App, AgentAccess.AppOnly, "Fazer perguntas", "Para e pergunta quando falta algo"),
        AgentFeature("web.read", FeatureGroup.Internet, AgentAccess.AppAndWeb, "Ler páginas", "Abre um endereço e lê o texto"),
        AgentFeature(
            "web.helper",
            FeatureGroup.Internet,
            AgentAccess.AppAndWeb,
            "Chamar o Subagente",
            "Divide uma pesquisa grande; precisa de Ler páginas",
        ),
        AgentFeature("mcp.exa", FeatureGroup.Tools, AgentAccess.AppAndWeb, "Exa", "Busca na internet"),
        AgentFeature("mcp.context7", FeatureGroup.Tools, AgentAccess.AppAndWeb, "Context7", "Documentação de bibliotecas"),
        AgentFeature("mcp.firecrawl", FeatureGroup.Tools, AgentAccess.AppAndWeb, "Firecrawl", "Lê e percorre sites inteiros"),
        AgentFeature("mcp.github", FeatureGroup.Tools, AgentAccess.AppWebAndCode, "GitHub", "Repositórios, issues e pull requests"),
        AgentFeature("mcp.ai-memory", FeatureGroup.Tools, AgentAccess.AppWebAndCode, "ai-memory", "Consulta a memória, sem gravar"),
        AgentFeature(
            "tools.codemode",
            FeatureGroup.Tools,
            AgentAccess.AppAndWeb,
            "Scripts com as ferramentas",
            "Junta várias chamadas num passo",
        ),
        AgentFeature(
            "skill.web-research",
            FeatureGroup.Skills,
            AgentAccess.AppAndWeb,
            "Pesquisa na internet",
            "Como pesquisar e conferir as fontes",
        ),
        AgentFeature(
            "computer.read",
            FeatureGroup.Computer,
            AgentAccess.AppWebAndCode,
            "Ler arquivos",
            "Abre e procura nos arquivos do projeto",
        ),
        AgentFeature(
            "computer.write",
            FeatureGroup.Computer,
            AgentAccess.AppWebAndCode,
            "Mudar arquivos",
            "Cria e edita arquivos do projeto",
        ),
        AgentFeature("computer.terminal", FeatureGroup.Computer, AgentAccess.AppWebAndCode, "Terminal", "Roda programas no computador"),
        AgentFeature("computer.browser", FeatureGroup.Computer, AgentAccess.AppWebAndCode, "Navegador", "Abre e usa sites"),
        AgentFeature(
            "computer.desktop",
            FeatureGroup.Computer,
            AgentAccess.AppWebAndCode,
            "Tela inteira",
            "Usa janelas e programas com mouse e teclado",
        ),
        AgentFeature("command.email", FeatureGroup.Commands, AgentAccess.AppOnly, "/email", "Liga o Gmail na conversa"),
        AgentFeature("command.compact", FeatureGroup.Commands, AgentAccess.AppOnly, "/compact", "Resume a conversa até aqui"),
    )

/** Os programas que a ficha sugere; a pessoa escreve o nome de qualquer outro. */
val SUGGESTED_PROGRAMS: List<String> =
    listOf(
        "git",
        "gh",
        "node",
        "npm",
        "npx",
        "pnpm",
        "python3",
        "pip",
        "make",
        "curl",
        "cat",
        "grep",
        "rg",
        "find",
        "sed",
        "jq",
        "ls",
        "mkdir",
        "cp",
        "mv",
        "rm",
    )

const val MAX_PROGRAMS = 60
private const val MAX_PROGRAM_NAME = 40
private val PROGRAM_NAME = Regex("[A-Za-z0-9][A-Za-z0-9._+-]*")

/** O nome de um programa: sem pasta, espaço nem nada que o shell leia de outro jeito. */
fun isProgramName(value: String): Boolean = value.length <= MAX_PROGRAM_NAME && PROGRAM_NAME.matches(value)

fun featuresOf(access: AgentAccess): List<String> = AGENT_FEATURES.filter { it.from <= access }.map { it.id }

/** O que está ligado, com `null` (tudo) já aberto. */
fun enabledFeatures(
    access: AgentAccess,
    features: List<String>?,
): List<String> = featuresOf(access).filter { features == null || it in features }

/** A lista como fica guardada: só o que o acesso oferece, na ordem da ficha. Tudo ligado é `null`. */
private fun storedFeatures(
    access: AgentAccess,
    features: List<String>,
): List<String>? = enabledFeatures(access, features).takeIf { it.size < featuresOf(access).size }

data class FeatureItem(
    val feature: AgentFeature,
    val on: Boolean,
)

data class FeatureGroupState(
    val group: FeatureGroup,
    val items: List<FeatureItem>,
) {
    val allOn: Boolean get() = items.all { it.on }

    /** Quantos estão ligados, por extenso. */
    val count: String
        get() {
            val lit = items.count { it.on }
            return when (lit) {
                items.size -> AgentTexts.ALL_ON
                0 -> AgentTexts.ALL_OFF
                else -> AgentTexts.someOn("$lit", "${items.size}")
            }
        }
}

/** Só os grupos que o acesso oferece, na ordem da ficha. */
fun featureGroups(draft: AgentDraft): List<FeatureGroupState> {
    val on = enabledFeatures(draft.access, draft.features)
    return FeatureGroup.entries.mapNotNull { group ->
        val items = AGENT_FEATURES.filter { it.group == group && it.from <= draft.access }.map { FeatureItem(it, it.id in on) }
        if (items.isEmpty()) null else FeatureGroupState(group, items)
    }
}

/** Liga ou desliga um recurso, ou um grupo inteiro. */
fun withFeatures(
    draft: AgentDraft,
    ids: List<String>,
    on: Boolean,
): AgentDraft {
    val rest = enabledFeatures(draft.access, draft.features) - ids.toSet()
    return draft.copy(features = storedFeatures(draft.access, if (on) rest + ids else rest))
}

/** Trocar o acesso guarda o que a pessoa já desligou; o que só o novo oferece chega ligado. */
fun withAccess(
    draft: AgentDraft,
    access: AgentAccess,
): AgentDraft {
    val features = draft.features ?: return draft.copy(access = access)
    val before = featuresOf(draft.access)
    return draft.copy(access = access, features = storedFeatures(access, featuresOf(access).filter { it !in before || it in features }))
}

/** A lista de programas só faz sentido com o terminal, ou com a tela, que também abre programas. */
fun showsPrograms(draft: AgentDraft): Boolean =
    enabledFeatures(draft.access, draft.features).any { it == "computer.terminal" || it == "computer.desktop" }

/** "Só os que eu escolher" começa com os sugeridos ligados: a pessoa tira o que não quer. */
fun withAnyProgram(
    draft: AgentDraft,
    any: Boolean,
): AgentDraft =
    if (any == (draft.programs == null)) draft else draft.copy(programs = if (any) null else SUGGESTED_PROGRAMS, typedProgram = "")

data class ProgramItem(
    val name: String,
    val on: Boolean,
)

/** Os sugeridos, na ordem deles, e depois os que a pessoa escreveu. */
fun programItems(programs: List<String>): List<ProgramItem> =
    (SUGGESTED_PROGRAMS + programs.filter { it !in SUGGESTED_PROGRAMS }).map { ProgramItem(it, it in programs) }

fun withProgram(
    draft: AgentDraft,
    name: String,
    on: Boolean,
): AgentDraft {
    val rest = draft.programs.orEmpty() - name
    return draft.copy(programs = if (on) rest + name else rest)
}

/** O que impede de acrescentar o programa escrito; `null` também quando não há nada escrito. */
fun programError(draft: AgentDraft): String? {
    val name = draft.typedProgram.trimmed()
    val programs = draft.programs
    return when {
        name.isEmpty() || programs == null || !showsPrograms(draft) -> null
        !isProgramName(name) -> AgentTexts.PROGRAM_INVALID
        name !in programs && programs.size >= MAX_PROGRAMS -> AgentTexts.programLimit("$MAX_PROGRAMS")
        else -> null
    }
}

/** O programa escrito entra na lista e o campo esvazia; o que não é um nome fica no campo. */
fun withTypedProgram(draft: AgentDraft): AgentDraft {
    val name = draft.typedProgram.trimmed()
    val programs = draft.programs
    if (name.isEmpty() || programs == null || !showsPrograms(draft) || programError(draft) != null) return draft
    return draft.copy(programs = if (name in programs) programs else programs + name, typedProgram = "")
}
