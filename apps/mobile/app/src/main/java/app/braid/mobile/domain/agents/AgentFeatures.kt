package app.braid.mobile.domain.agents

import app.braid.mobile.domain.task.plainText

/*
 * O que um agente pode usar, na ficha (ADR 0096): os recursos de cada acesso, em grupos, e os programas do terminal. São as regras
 * de `lib/person-agents/features.ts` e a lista de `@repo/contracts` (agent-features), conferidas pelas fixtures `person-agent-rules`.
 */

/**
 * Os grupos, na ordem da ficha: as skills da pessoa têm o delas, e as do app se dividem pelo assunto. O nome diz o que há dentro,
 * também para quem só ouve o botão.
 */
enum class FeatureGroup(
    val code: String,
    val label: String,
) {
    OwnSkills("skills.own", "Suas"),
    InternetSkills("skills.internet", "Internet"),
    ComputerSkills("skills.computer", "Computador"),
    CodeSkills("skills.code", "Código"),
    PlanningSkills("skills.planning", "Planejar"),
    ConversationSkills("skills.conversation", "Conversa"),
    Mcp("mcp", "Servidores MCP"),
    App("app", "App"),
    Internet("internet", "Internet"),
    Computer("computer", "Computador"),
    Tools("tools", "Scripts"),
    Commands("commands", "Comandos do chat"),
}

/** As abas de "O que pode usar", uma para cada tipo de coisa que o agente usa (ADR 0108): o que é, e os grupos dela. */
enum class FeatureTab(
    val code: String,
    val title: String,
    val hint: String,
    val groups: List<FeatureGroup>,
) {
    Skills(
        "skills",
        "Skills",
        "Textos que ensinam um jeito de trabalhar. O agente lê quando o assunto pede, e nenhuma dá ferramenta nova.",
        listOf(
            FeatureGroup.OwnSkills,
            FeatureGroup.InternetSkills,
            FeatureGroup.ComputerSkills,
            FeatureGroup.CodeSkills,
            FeatureGroup.PlanningSkills,
            FeatureGroup.ConversationSkills,
        ),
    ),
    Mcp(
        "mcp",
        "MCP",
        "Serviços de fora que emprestam as ferramentas deles. Exa, Firecrawl, GitHub e ai-memory também precisam da sua chave em Provedores.",
        listOf(FeatureGroup.Mcp),
    ),
    Tools(
        "tools",
        "Ferramentas",
        "Ações prontas que já vêm com o app, como criar uma tarefa, ler uma página ou usar o computador.",
        listOf(FeatureGroup.App, FeatureGroup.Internet, FeatureGroup.Computer, FeatureGroup.Tools),
    ),
    Commands(
        "commands",
        "Comandos",
        "O que você digita no chat. Vale o agente que respondeu por último na conversa.",
        listOf(FeatureGroup.Commands),
    ),
}

/** O que falta para um recurso ligado valer, abaixo da descrição dele. */
enum class FeatureCondition(
    val code: String,
    val label: String,
) {
    Asked("asked", "Só se você pedir"),
    Desktop("desktop", "Precisa de Tela inteira"),
}

data class AgentFeature(
    val id: String,
    val group: FeatureGroup,
    /** O menor acesso que o oferece. */
    val from: AgentAccess,
    /** Na skill e no servidor MCP, o nome e a descrição são os deles, sem traduzir. */
    val label: String,
    val hint: String,
    /** Os assuntos, sem o `#`. São nossos: nem o `SKILL.md` nem o servidor MCP os traz. */
    val tags: List<String> = emptyList(),
    val condition: FeatureCondition? = null,
)

val AGENT_FEATURES: List<AgentFeature> =
    listOf(
        AgentFeature("app.read", FeatureGroup.App, AgentAccess.AppOnly, "Consultar itens do app", "Tarefas, artefatos, séries e projetos"),
        AgentFeature(
            "app.tasks",
            FeatureGroup.App,
            AgentAccess.AppOnly,
            "Criar e editar tarefas",
            "Também conclui e muda o horário",
            tags = listOf("tarefas"),
        ),
        AgentFeature(
            "app.artifacts",
            FeatureGroup.App,
            AgentAccess.AppOnly,
            "Criar e editar artefatos",
            "Notas, sono, treino e conversas resumidas",
            tags = listOf("artefatos", "saúde"),
        ),
        AgentFeature(
            "app.recurrences",
            FeatureGroup.App,
            AgentAccess.AppOnly,
            "Criar e editar séries",
            "O que se repete na agenda",
            tags = listOf("séries"),
        ),
        AgentFeature(
            "app.projects",
            FeatureGroup.App,
            AgentAccess.AppOnly,
            "Criar projetos",
            "Um projeto novo quando o pedido pede",
            tags = listOf("projetos"),
        ),
        AgentFeature(
            "app.types",
            FeatureGroup.App,
            AgentAccess.AppOnly,
            "Tipos de artefato seus",
            "Cria, muda e registra nos seus tipos",
            tags = listOf("artefatos"),
        ),
        AgentFeature("app.delete", FeatureGroup.App, AgentAccess.AppOnly, "Apagar itens do app", "Tarefas, artefatos e séries"),
        AgentFeature(
            "app.schedule",
            FeatureGroup.App,
            AgentAccess.AppOnly,
            "Agendar tarefas do agente",
            "Você ainda confirma cada uma",
            tags = listOf("tarefas"),
        ),
        AgentFeature(
            "app.places",
            FeatureGroup.App,
            AgentAccess.AppOnly,
            "Buscar lugares no mapa",
            "Endereços para uma tarefa",
            tags = listOf("tarefas"),
        ),
        AgentFeature(
            "app.conversation",
            FeatureGroup.App,
            AgentAccess.AppOnly,
            "Organizar a conversa",
            "Põe num projeto ou manda para revisão",
            tags = listOf("projetos", "revisão"),
        ),
        AgentFeature(
            "app.ask",
            FeatureGroup.App,
            AgentAccess.AppOnly,
            "Fazer perguntas",
            "Para e pergunta quando falta algo",
            tags = listOf("perguntas"),
        ),
        AgentFeature(
            "web.read",
            FeatureGroup.Internet,
            AgentAccess.AppAndWeb,
            "Ler páginas",
            "Abre um endereço e lê o texto",
            tags = listOf("páginas", "busca"),
        ),
        AgentFeature(
            "web.helper",
            FeatureGroup.Internet,
            AgentAccess.AppAndWeb,
            "Chamar o Subagente",
            "Divide uma pesquisa grande; precisa de Ler páginas",
            tags = listOf("agentes"),
        ),
        AgentFeature(
            "computer.read",
            FeatureGroup.Computer,
            AgentAccess.AppWebAndCode,
            "Ler arquivos",
            "Abre e procura nos arquivos do projeto",
            tags = listOf("arquivos", "busca"),
        ),
        AgentFeature(
            "computer.write",
            FeatureGroup.Computer,
            AgentAccess.AppWebAndCode,
            "Mudar arquivos",
            "Cria e edita arquivos do projeto",
            tags = listOf("arquivos"),
        ),
        AgentFeature(
            "computer.terminal",
            FeatureGroup.Computer,
            AgentAccess.AppWebAndCode,
            "Terminal",
            "Roda programas no computador",
            tags = listOf("scripts"),
        ),
        AgentFeature(
            "computer.browser",
            FeatureGroup.Computer,
            AgentAccess.AppWebAndCode,
            "Navegador",
            "Abre e usa sites",
            tags = listOf("tela", "páginas"),
        ),
        AgentFeature(
            "computer.desktop",
            FeatureGroup.Computer,
            AgentAccess.AppWebAndCode,
            "Tela inteira",
            "Usa janelas e programas com mouse e teclado",
            tags = listOf("tela"),
        ),
        AgentFeature(
            "tools.codemode",
            FeatureGroup.Tools,
            AgentAccess.AppAndWeb,
            "Scripts com as ferramentas",
            "Junta várias chamadas num passo, também as dos MCPs",
            tags = listOf("scripts"),
        ),
        AgentFeature(
            "mcp.exa",
            FeatureGroup.Mcp,
            AgentAccess.AppAndWeb,
            "exa",
            "Web search (Exa) with domain, date and category filters, and page reading as markdown.",
            tags = listOf("busca", "páginas"),
        ),
        AgentFeature(
            "mcp.context7",
            FeatureGroup.Mcp,
            AgentAccess.AppAndWeb,
            "context7",
            "Up-to-date documentation of libraries and frameworks: resolve the library, then query its docs.",
            tags = listOf("docs"),
        ),
        AgentFeature(
            "mcp.firecrawl",
            FeatureGroup.Mcp,
            AgentAccess.AppAndWeb,
            "firecrawl",
            "Firecrawl: search, scrape, map and crawl of web pages.",
            tags = listOf("busca", "páginas"),
        ),
        AgentFeature(
            "mcp.github",
            FeatureGroup.Mcp,
            AgentAccess.AppWebAndCode,
            "github",
            "GitHub with a personal token: repositories, files, issues, pull requests and actions.",
            tags = listOf("github", "issues"),
        ),
        AgentFeature(
            "mcp.ai-memory",
            FeatureGroup.Mcp,
            AgentAccess.AppWebAndCode,
            "ai-memory",
            "Persistent memory (ai-memory): memory_query, memory_read_page and the other memory tools.",
            tags = listOf("memória"),
        ),
        AgentFeature(
            "skill.web-research",
            FeatureGroup.InternetSkills,
            AgentAccess.AppAndWeb,
            "web-research",
            "Playbook de pesquisa na internet com integridade: buscar em paralelo, ler a fonte primária, PDFs e páginas " +
                "dinâmicas, conferir dados vivos, números e divergências entre fontes. Use sempre que a tarefa pedir buscar, " +
                "cruzar ou validar informação atual da web (preços, rankings, versões, notícias, APIs públicas).",
            tags = listOf("busca"),
        ),
        AgentFeature(
            "skill.grilling",
            FeatureGroup.PlanningSkills,
            AgentAccess.AppOnly,
            "grilling",
            "Grill the user relentlessly about a plan, decision, or idea. Use when the user wants to stress-test their " +
                "thinking, or uses any 'grill' trigger phrases.",
            tags = listOf("perguntas"),
        ),
        AgentFeature(
            "skill.to-questionnaire",
            FeatureGroup.PlanningSkills,
            AgentAccess.AppOnly,
            "to-questionnaire",
            "Turn a decision you can't fully answer into a questionnaire for someone else to fill in.",
            tags = listOf("perguntas"),
            condition = FeatureCondition.Asked,
        ),
        AgentFeature(
            "skill.agent-desktop",
            FeatureGroup.ComputerSkills,
            AgentAccess.AppWebAndCode,
            "agent-desktop",
            "Operate the programs on the person's computer screen through the accessibility tree, with the desktop_* " +
                "tools. Use for desktop GUI tasks: observe controls, click, edit fields, navigate menus, manage windows or " +
                "launch apps.",
            tags = listOf("tela"),
            condition = FeatureCondition.Desktop,
        ),
        AgentFeature(
            "skill.diagnosing-bugs",
            FeatureGroup.CodeSkills,
            AgentAccess.AppWebAndCode,
            "diagnosing-bugs",
            "Diagnosis loop for hard bugs and performance regressions. Use when the user says \"diagnose\"/\"debug " +
                "this\", or reports something broken/throwing/failing/slow.",
            tags = listOf("bugs"),
        ),
        AgentFeature(
            "skill.tdd",
            FeatureGroup.CodeSkills,
            AgentAccess.AppWebAndCode,
            "tdd",
            "Test-driven development. Use when the user wants to build features or fix bugs test-first, mentions " +
                "\"red-green-refactor\", or wants integration tests.",
            tags = listOf("bugs"),
        ),
        AgentFeature(
            "skill.code-review",
            FeatureGroup.CodeSkills,
            AgentAccess.AppWebAndCode,
            "code-review",
            "Review the changes since a fixed point (commit, branch, tag, or merge-base) along two axes: Standards (does " +
                "the code follow this repo's documented coding standards?) and Spec (does the code match what the originating " +
                "issue/spec asked for?). Runs both reviews in parallel sub-agents and reports them side by side. Use when the " +
                "user wants to review a branch, a PR, work-in-progress changes, or asks to \"review since X\".",
            tags = listOf("revisão", "github"),
        ),
        AgentFeature(
            "skill.codebase-design",
            FeatureGroup.CodeSkills,
            AgentAccess.AppWebAndCode,
            "codebase-design",
            "Shared vocabulary for designing deep modules. Use when the user wants to design or improve a module's " +
                "interface, find deepening opportunities, decide where a seam goes, make code more testable or AI-navigable, " +
                "or when another skill needs the deep-module vocabulary.",
            tags = listOf("design"),
        ),
        AgentFeature(
            "skill.domain-modeling",
            FeatureGroup.CodeSkills,
            AgentAccess.AppWebAndCode,
            "domain-modeling",
            "Build and sharpen a project's domain model. Use when discussing codebase terminology, writing or editing a " +
                "GLOSSARY.md, or recording or editing an ADR.",
            tags = listOf("docs"),
        ),
        AgentFeature(
            "skill.prototype",
            FeatureGroup.PlanningSkills,
            AgentAccess.AppWebAndCode,
            "prototype",
            "Build a throwaway prototype to answer a design question. Use when the user wants to sanity-check whether a " +
                "state model or logic feels right, or explore what a UI should look like.",
            tags = listOf("design"),
        ),
        AgentFeature(
            "skill.research",
            FeatureGroup.InternetSkills,
            AgentAccess.AppWebAndCode,
            "research",
            "Investigate a question against high-trust primary sources and capture the findings as a Markdown file in the " +
                "repo. Use when the user wants a topic researched, docs or API facts gathered, or reading legwork delegated " +
                "to a background agent.",
            tags = listOf("busca", "docs"),
        ),
        AgentFeature(
            "skill.pr",
            FeatureGroup.CodeSkills,
            AgentAccess.AppWebAndCode,
            "pr",
            "Use when writing a PR body.",
            tags = listOf("github"),
        ),
        AgentFeature(
            "skill.wizard",
            FeatureGroup.ComputerSkills,
            AgentAccess.AppWebAndCode,
            "wizard",
            "Generate an interactive bash wizard that walks a human through steps only they can perform. Use when " +
                "provisioning infrastructure, setting up credentials or CI secrets, walking an unfamiliar third-party " +
                "dashboard, or running a one-off migration or cutover. Don't invoke this for steps the agent can perform " +
                "itself.",
            tags = listOf("scripts"),
        ),
        AgentFeature(
            "skill.writing-for-agents",
            FeatureGroup.CodeSkills,
            AgentAccess.AppWebAndCode,
            "writing-for-agents",
            "Writing documents for agents. Use when creating or editing skills, or modifying AGENTS.md or CLAUDE.md.",
            tags = listOf("docs", "agentes"),
        ),
        AgentFeature(
            "skill.grill-with-docs",
            FeatureGroup.PlanningSkills,
            AgentAccess.AppWebAndCode,
            "grill-with-docs",
            "A relentless interview to sharpen a plan or design, which also creates docs (ADR's and glossary) as we go.",
            tags = listOf("perguntas", "docs"),
            condition = FeatureCondition.Asked,
        ),
        AgentFeature(
            "skill.to-spec",
            FeatureGroup.PlanningSkills,
            AgentAccess.AppWebAndCode,
            "to-spec",
            "Turn the current conversation into a spec and publish it to the project issue tracker: no interview, just " +
                "synthesis of what you've already discussed.",
            tags = listOf("issues"),
            condition = FeatureCondition.Asked,
        ),
        AgentFeature(
            "skill.to-tickets",
            FeatureGroup.PlanningSkills,
            AgentAccess.AppWebAndCode,
            "to-tickets",
            "Break a plan, spec, or the current conversation into a set of tracer-bullet tickets, each declaring its " +
                "blocking edges, published to the configured tracker (edges as text in one file per ticket locally, or native " +
                "blocking links on a real tracker).",
            tags = listOf("issues"),
            condition = FeatureCondition.Asked,
        ),
        AgentFeature(
            "skill.implement",
            FeatureGroup.CodeSkills,
            AgentAccess.AppWebAndCode,
            "implement",
            "Implement a piece of work based on a spec or set of tickets.",
            tags = listOf("issues"),
            condition = FeatureCondition.Asked,
        ),
        AgentFeature(
            "skill.implement-spec",
            FeatureGroup.CodeSkills,
            AgentAccess.AppWebAndCode,
            "implement-spec",
            "Implement the result of /to-spec and /to-tickets in code.",
            tags = listOf("issues"),
            condition = FeatureCondition.Asked,
        ),
        AgentFeature(
            "skill.triage",
            FeatureGroup.PlanningSkills,
            AgentAccess.AppWebAndCode,
            "triage",
            "Move issues and external PRs through a state machine of triage roles, categorise, verify, grill if needed, " +
                "and write agent-ready briefs.",
            tags = listOf("issues", "github"),
            condition = FeatureCondition.Asked,
        ),
        AgentFeature(
            "skill.wayfinder",
            FeatureGroup.PlanningSkills,
            AgentAccess.AppWebAndCode,
            "wayfinder",
            "Plan a huge chunk of work (more than one agent session can hold) as a shared map of decision tickets on your " +
                "issue tracker, and resolve them one at a time until the way to the destination is clear.",
            tags = listOf("issues"),
            condition = FeatureCondition.Asked,
        ),
        AgentFeature(
            "skill.improve-codebase-architecture",
            FeatureGroup.CodeSkills,
            AgentAccess.AppWebAndCode,
            "improve-codebase-architecture",
            "Scan a codebase for deepening opportunities, present them as a visual HTML report, then grill through " +
                "whichever one you pick.",
            tags = listOf("design"),
            condition = FeatureCondition.Asked,
        ),
        AgentFeature(
            "skill.retro",
            FeatureGroup.ConversationSkills,
            AgentAccess.AppWebAndCode,
            "retro",
            "Conduct a retrospective on a coding session.",
            tags = listOf("revisão"),
            condition = FeatureCondition.Asked,
        ),
        AgentFeature(
            "skill.handoff",
            FeatureGroup.ConversationSkills,
            AgentAccess.AppWebAndCode,
            "handoff",
            "Compact the current conversation into a handoff document for another agent to pick up.",
            tags = listOf("memória", "agentes"),
            condition = FeatureCondition.Asked,
        ),
        AgentFeature(
            "skill.teach",
            FeatureGroup.ConversationSkills,
            AgentAccess.AppWebAndCode,
            "teach",
            "Teach the user a new skill or concept, within this workspace.",
            tags = listOf("docs"),
            condition = FeatureCondition.Asked,
        ),
        AgentFeature("command.email", FeatureGroup.Commands, AgentAccess.AppOnly, "/email", "Liga o Gmail na conversa"),
        AgentFeature("command.compact", FeatureGroup.Commands, AgentAccess.AppOnly, "/compact", "Resume a conversa até aqui"),
    )

/** Os nomes que já são de uma skill do app. */
val APP_SKILL_NAMES: List<String> = AGENT_FEATURES.filter { it.group in FeatureTab.Skills.groups }.map { it.id.removePrefix("skill.") }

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

/** O que vem ligado quando a pessoa não escolheu nada: tudo o que o acesso oferece, menos o que só ela liga. */
private fun defaultFeaturesOf(access: AgentAccess): List<String> = featuresOf(access) - OPT_IN_FEATURES

/** O que está ligado, com `null` já aberto. */
fun enabledFeatures(
    access: AgentAccess,
    features: List<String>?,
): List<String> = features?.let { chosen -> featuresOf(access).filter { it in chosen } } ?: defaultFeaturesOf(access)

/** A lista como fica guardada: só o que o acesso oferece, na ordem da ficha. Exatamente o que vem ligado é `null`. */
internal fun storedFeatures(
    access: AgentAccess,
    features: List<String>,
): List<String>? = enabledFeatures(access, features).takeIf { it != defaultFeaturesOf(access) }

/** Um interruptor da ficha: um recurso do app ou uma skill que a pessoa instalou. */
data class FeatureItem(
    val id: String,
    val label: String,
    val hint: String,
    val on: Boolean,
    val installed: Boolean,
    /** Escrita pela pessoa: dá para editar. */
    val created: Boolean = false,
    /** Os assuntos, sem o `#`. */
    val tags: List<String> = emptyList(),
    /** O que falta para ele valer, ainda que ligado. */
    val condition: FeatureCondition? = null,
)

data class FeatureGroupState(
    val group: FeatureGroup,
    val items: List<FeatureItem>,
) {
    val allOn: Boolean get() = items.all { it.on }

    /** Quantos estão ligados, por extenso. */
    val count: String get() = countText(items)
}

private fun countText(items: List<FeatureItem>): String =
    when (val lit = items.count { it.on }) {
        items.size -> AgentTexts.ALL_ON
        0 -> AgentTexts.ALL_OFF
        else -> AgentTexts.someOn("$lit", "${items.size}")
    }

/** Só os grupos que o acesso oferece, na ordem da ficha. As skills da pessoa têm o grupo delas. */
fun featureGroups(
    draft: AgentDraft,
    installed: List<InstalledSkill>,
): List<FeatureGroupState> {
    val on = enabledFeatures(draft.access, draft.features)
    return FeatureGroup.entries.mapNotNull { group ->
        val items =
            if (group == FeatureGroup.OwnSkills) {
                skillsFor(draft.access, installed).map {
                    FeatureItem(
                        it.id,
                        it.name,
                        it.description,
                        it.id in draft.skills,
                        installed = true,
                        created = it.isCreated,
                        condition = FeatureCondition.Asked.takeIf { _ -> it.onlyWhenAsked },
                    )
                }
            } else {
                AGENT_FEATURES
                    .filter { it.group == group && it.from <= draft.access && it.id !in PERMISSION_ONLY_FEATURES }
                    .map {
                        FeatureItem(it.id, it.label, it.hint, it.id in on, installed = false, tags = it.tags, condition = it.condition)
                    }
            }
        items.takeIf { it.isNotEmpty() }?.let { FeatureGroupState(group, it) }
    }
}

/** Uma aba de "O que pode usar", com o que o acesso oferece. */
data class FeatureTabState(
    val tab: FeatureTab,
    val groups: List<FeatureGroupState>,
) {
    private val items: List<FeatureItem> get() = groups.flatMap { it.items }

    /** Quantos estão ligados, em número e por extenso. */
    val on: Int get() = items.count { it.on }
    val count: String get() = countText(items)

    /** Os assuntos para filtrar, do mais usado ao menos; vazio numa lista curta, que se lê de uma vez. */
    val tags: List<String>
        get() {
            val tagged = items.filter { it.tags.isNotEmpty() }
            if (tagged.size < MIN_ITEMS_FOR_TAGS) return emptyList()
            val uses = tagged.flatMap { it.tags }.groupingBy { it }.eachCount()
            return uses.keys.sortedByDescending { uses.getValue(it) }
        }
}

private const val MIN_ITEMS_FOR_TAGS = 8

/** Uma aba por tipo; a que não tem nenhum grupo no acesso some. */
fun featureTabs(
    draft: AgentDraft,
    installed: List<InstalledSkill>,
): List<FeatureTabState> {
    val offered = featureGroups(draft, installed)
    return FeatureTab.entries
        .map { tab -> FeatureTabState(tab, offered.filter { it.group in tab.groups }) }
        .filter { it.groups.isNotEmpty() }
}

/** Os grupos só com o que tem o assunto, contados de novo: "Ligar tudo" vale para o que está à vista. */
fun taggedGroups(
    groups: List<FeatureGroupState>,
    tag: String,
): List<FeatureGroupState> =
    groups.map { state -> state.copy(items = state.items.filter { tag in it.tags }) }.filter { it.items.isNotEmpty() }

/** As palavras de uma busca, sem acento nem o `#` de uma tag ou a barra de um comando. */
private fun searchWords(query: String): List<String> =
    plainText(query).split(SPACES).map { it.trimStart('#', '/') }.filter { it.isNotEmpty() }

/** Um `#` sozinho ainda não busca nada. */
fun isSearching(query: String): Boolean = searchWords(query).isNotEmpty()

data class FeatureMatches(
    val tab: FeatureTab,
    val items: List<FeatureItem>,
)

/** O que tem todas as palavras no nome, na descrição, nas tags ou no nome do grupo, em todas as abas. */
fun searchFeatures(
    tabs: List<FeatureTabState>,
    query: String,
): List<FeatureMatches> {
    val words = searchWords(query)
    return tabs
        .map { state ->
            val items =
                state.groups.flatMap { (group, items) ->
                    items.filter { item ->
                        val text = plainText((listOf(item.label, item.hint, group.label) + item.tags).joinToString(" "))
                        words.all { it in text }
                    }
                }
            FeatureMatches(state.tab, items)
        }.filter { it.items.isNotEmpty() }
}

/** Liga ou desliga um interruptor, ou um grupo inteiro. */
fun withItems(
    draft: AgentDraft,
    items: List<FeatureItem>,
    on: Boolean,
): AgentDraft {
    val (installed, own) = items.partition { it.installed }
    val ids = own.map { it.id }
    val skills = installed.map { it.id }
    val rest = enabledFeatures(draft.access, draft.features) - ids.toSet()
    val others = draft.skills - skills.toSet()
    return draft.copy(
        features = if (ids.isEmpty()) draft.features else storedFeatures(draft.access, if (on) rest + ids else rest),
        skills = if (on) others + skills else others,
    )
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
