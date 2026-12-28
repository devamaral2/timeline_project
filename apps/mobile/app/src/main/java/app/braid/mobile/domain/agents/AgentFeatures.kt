package app.braid.mobile.domain.agents

/*
 * O que um agente pode usar, na ficha (ADR 0096): os recursos de cada acesso, em grupos, e os programas do terminal. São as regras
 * de `lib/person-agents/features.ts` e a lista de `@repo/contracts` (agent-features), conferidas pelas fixtures `person-agent-rules`.
 */

/** Os grupos, na ordem da ficha. O nome diz o que há dentro, também para quem só ouve o botão. */
enum class FeatureGroup(
    val code: String,
    val label: String,
) {
    App("app", "App"),
    Internet("internet", "Internet"),
    Computer("computer", "Computador"),
    Tools("tools", "Scripts"),
    Mcp("mcp", "Servidores MCP"),
    Skills("skills", "Skills do app e instaladas"),
    Commands("commands", "Comandos do chat"),
}

/** As seções da ficha, uma para cada tipo de coisa que o agente usa (ADR 0098): o que é, e os grupos dela. */
enum class FeatureSection(
    val title: String,
    val hint: String,
    val groups: List<FeatureGroup>,
) {
    Tools(
        "Ferramentas",
        "Ações prontas que já vêm com o app, como criar uma tarefa, ler uma página ou usar o computador.",
        listOf(FeatureGroup.App, FeatureGroup.Internet, FeatureGroup.Computer, FeatureGroup.Tools),
    ),
    Mcp(
        "MCP",
        "Serviços de fora que emprestam as ferramentas deles. Exa, Firecrawl, GitHub e ai-memory também precisam da sua chave em Provedores.",
        listOf(FeatureGroup.Mcp),
    ),
    Skills(
        "Skills",
        "Textos que ensinam um jeito de trabalhar. O agente lê quando o assunto pede, e nenhuma dá ferramenta nova.",
        listOf(FeatureGroup.Skills),
    ),
    Commands(
        "Comandos",
        "O que você digita no chat. Vale o agente que respondeu por último na conversa.",
        listOf(FeatureGroup.Commands),
    ),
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
        AgentFeature(
            "tools.codemode",
            FeatureGroup.Tools,
            AgentAccess.AppAndWeb,
            "Scripts com as ferramentas",
            "Junta várias chamadas num passo, também as dos MCPs",
        ),
        AgentFeature("mcp.exa", FeatureGroup.Mcp, AgentAccess.AppAndWeb, "Exa", "Busca na internet"),
        AgentFeature("mcp.context7", FeatureGroup.Mcp, AgentAccess.AppAndWeb, "Context7", "Documentação de bibliotecas"),
        AgentFeature("mcp.firecrawl", FeatureGroup.Mcp, AgentAccess.AppAndWeb, "Firecrawl", "Lê e percorre sites inteiros"),
        AgentFeature("mcp.github", FeatureGroup.Mcp, AgentAccess.AppWebAndCode, "GitHub", "Repositórios, issues e pull requests"),
        AgentFeature("mcp.ai-memory", FeatureGroup.Mcp, AgentAccess.AppWebAndCode, "ai-memory", "Consulta a memória, sem gravar"),
        AgentFeature(
            "skill.web-research",
            FeatureGroup.Skills,
            AgentAccess.AppAndWeb,
            "Pesquisa na internet",
            "Como pesquisar e conferir as fontes",
        ),
        AgentFeature(
            "skill.grilling",
            FeatureGroup.Skills,
            AgentAccess.AppOnly,
            "Questionar um plano",
            "Faz perguntas até o plano ficar claro",
        ),
        AgentFeature(
            "skill.to-questionnaire",
            FeatureGroup.Skills,
            AgentAccess.AppOnly,
            "Montar um questionário",
            "Perguntas para outra pessoa responder; só quando você pedir",
        ),
        AgentFeature(
            "skill.agent-desktop",
            FeatureGroup.Skills,
            AgentAccess.AppWebAndCode,
            "Usar programas na tela",
            "Da Vercel; precisa de Tela inteira",
        ),
        AgentFeature(
            "skill.diagnosing-bugs",
            FeatureGroup.Skills,
            AgentAccess.AppWebAndCode,
            "Investigar bugs",
            "Acha a causa antes de corrigir",
        ),
        AgentFeature("skill.tdd", FeatureGroup.Skills, AgentAccess.AppWebAndCode, "Testes primeiro", "Escreve o teste e depois o código"),
        AgentFeature(
            "skill.code-review",
            FeatureGroup.Skills,
            AgentAccess.AppWebAndCode,
            "Revisar código",
            "Confere as regras do projeto e o pedido",
        ),
        AgentFeature(
            "skill.codebase-design",
            FeatureGroup.Skills,
            AgentAccess.AppWebAndCode,
            "Desenhar módulos",
            "Módulos simples de usar e de testar",
        ),
        AgentFeature(
            "skill.domain-modeling",
            FeatureGroup.Skills,
            AgentAccess.AppWebAndCode,
            "Modelar o domínio",
            "Termos do projeto e decisões registradas",
        ),
        AgentFeature(
            "skill.prototype",
            FeatureGroup.Skills,
            AgentAccess.AppWebAndCode,
            "Fazer um protótipo",
            "Um teste rápido para decidir algo",
        ),
        AgentFeature(
            "skill.research",
            FeatureGroup.Skills,
            AgentAccess.AppWebAndCode,
            "Pesquisa em arquivo",
            "Pesquisa em fontes primárias e guarda no projeto",
        ),
        AgentFeature("skill.pr", FeatureGroup.Skills, AgentAccess.AppWebAndCode, "Descrever um PR", "O texto de um pull request"),
        AgentFeature(
            "skill.wizard",
            FeatureGroup.Skills,
            AgentAccess.AppWebAndCode,
            "Criar um passo a passo",
            "Um assistente de terminal para o que só você faz",
        ),
        AgentFeature(
            "skill.writing-for-agents",
            FeatureGroup.Skills,
            AgentAccess.AppWebAndCode,
            "Escrever para agentes",
            "Skills, AGENTS.md e CLAUDE.md",
        ),
        AgentFeature(
            "skill.grill-with-docs",
            FeatureGroup.Skills,
            AgentAccess.AppWebAndCode,
            "Questionar e documentar",
            "Questiona o plano e registra as decisões; só quando você pedir",
        ),
        AgentFeature(
            "skill.to-spec",
            FeatureGroup.Skills,
            AgentAccess.AppWebAndCode,
            "Transformar em spec",
            "Escreve a spec da conversa; só quando você pedir",
        ),
        AgentFeature(
            "skill.to-tickets",
            FeatureGroup.Skills,
            AgentAccess.AppWebAndCode,
            "Dividir em tickets",
            "Quebra uma spec em tarefas; só quando você pedir",
        ),
        AgentFeature(
            "skill.implement",
            FeatureGroup.Skills,
            AgentAccess.AppWebAndCode,
            "Implementar um ticket",
            "Faz o que o ticket pede; só quando você pedir",
        ),
        AgentFeature(
            "skill.implement-spec",
            FeatureGroup.Skills,
            AgentAccess.AppWebAndCode,
            "Implementar uma spec",
            "Faz todos os tickets da spec; só quando você pedir",
        ),
        AgentFeature(
            "skill.triage",
            FeatureGroup.Skills,
            AgentAccess.AppWebAndCode,
            "Triar issues",
            "Organiza issues e PRs de fora; só quando você pedir",
        ),
        AgentFeature(
            "skill.wayfinder",
            FeatureGroup.Skills,
            AgentAccess.AppWebAndCode,
            "Mapear um trabalho grande",
            "Divide em decisões e resolve uma a uma; só quando você pedir",
        ),
        AgentFeature(
            "skill.improve-codebase-architecture",
            FeatureGroup.Skills,
            AgentAccess.AppWebAndCode,
            "Melhorar a arquitetura",
            "Procura o que simplificar no projeto; só quando você pedir",
        ),
        AgentFeature(
            "skill.retro",
            FeatureGroup.Skills,
            AgentAccess.AppWebAndCode,
            "Fazer a retrospectiva",
            "O que melhorar depois de uma sessão; só quando você pedir",
        ),
        AgentFeature(
            "skill.handoff",
            FeatureGroup.Skills,
            AgentAccess.AppWebAndCode,
            "Passar o trabalho adiante",
            "Resume a conversa para outro agente; só quando você pedir",
        ),
        AgentFeature(
            "skill.teach",
            FeatureGroup.Skills,
            AgentAccess.AppWebAndCode,
            "Ensinar um assunto",
            "Aulas guardadas no projeto; só quando você pedir",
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

/** Um interruptor da ficha: um recurso do app ou uma skill que a pessoa instalou. */
data class FeatureItem(
    val id: String,
    val label: String,
    val hint: String,
    val on: Boolean,
    val installed: Boolean,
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

/** Só os grupos que o acesso oferece, na ordem da ficha. As skills instaladas vêm depois das do app. */
fun featureGroups(
    draft: AgentDraft,
    installed: List<InstalledSkill>,
): List<FeatureGroupState> {
    val on = enabledFeatures(draft.access, draft.features)
    return FeatureGroup.entries.mapNotNull { group ->
        val own =
            AGENT_FEATURES
                .filter { it.group == group && it.from <= draft.access }
                .map { FeatureItem(it.id, it.label, it.hint, it.id in on, installed = false) }
        val skills =
            skillsFor(draft.access, installed)
                .takeIf { group == FeatureGroup.Skills }
                .orEmpty()
                .map { FeatureItem(it.id, it.name, it.description, it.id in draft.skills, installed = true) }
        (own + skills).takeIf { it.isNotEmpty() }?.let { FeatureGroupState(group, it) }
    }
}

/** Os grupos em seções; a seção sem nenhum grupo no acesso some. */
fun featureSections(
    draft: AgentDraft,
    installed: List<InstalledSkill>,
): List<Pair<FeatureSection, List<FeatureGroupState>>> {
    val offered = featureGroups(draft, installed)
    return FeatureSection.entries
        .map { section -> section to offered.filter { it.group in section.groups } }
        .filter { (_, groups) -> groups.isNotEmpty() }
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
