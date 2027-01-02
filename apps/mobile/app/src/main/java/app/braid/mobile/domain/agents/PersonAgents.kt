package app.braid.mobile.domain.agents

import app.braid.mobile.domain.chat.PickerTargetKind
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.request.ModelSelection

/** `receiver` recebe pedidos do Roteador; `checker` (Verificador) e `helper` (Subagente) trabalham por trás. */
enum class PersonAgentKind(
    val code: String,
) {
    Receiver("receiver"),
    Checker("checker"),
    Helper("helper"),
}

/** O nível de acesso de um agente, do menor ao maior. A pessoa não o escolhe: ele sai das permissões dela ([AgentPermission]). */
enum class AgentAccess(
    val code: String,
) {
    AppOnly("organizador"),
    AppAndWeb("researcher"),
    AppWebAndCode("coder"),
}

/** Um agente da pessoa (spec #509). */
data class PersonAgent(
    val id: String,
    val kind: PersonAgentKind,
    /** Qual dos prontos o agente é, quando é um. */
    val origin: String?,
    val name: String,
    val icon: String,
    /** Quando usar. */
    val whenToUse: String,
    /** Como trabalhar; vazio quando a pessoa não disse. */
    val how: String,
    /** `null` em quem trabalha por trás. */
    val access: AgentAccess?,
    /** Os recursos ligados dentro do acesso; `null`: tudo o que ele oferece. */
    val features: List<String>?,
    /** Os ids das skills instaladas que ele usa. */
    val skills: List<String>,
    /** Os programas que o terminal dele roda; `null`: qualquer um. */
    val programs: List<String>?,
    /** `null`: segue a conversa (no Verificador, o modelo do app). */
    val model: ModelSelection?,
)

/** O que preenche a ficha de um agente novo: um exemplo ou, com [origin], um pronto removido. */
data class AgentTemplate(
    val name: String,
    val icon: String,
    val whenToUse: String,
    val how: String,
    val access: AgentAccess?,
    val origin: String? = null,
    val kind: PersonAgentKind = PersonAgentKind.Receiver,
)

/** `GET /api/ai/agents`. */
data class PersonAgents(
    /** O modelo do Roteador, que não tem esforço: aqui vai com "Médio". `null`: o do app. */
    val routerModel: ModelSelection?,
    /** Os que garantem a privacidade: os únicos do Roteador e do Verificador. */
    val privateProviders: List<ModelProvider>,
    /** Na ordem da tela: quem recebe pedidos e depois quem trabalha por trás. */
    val agents: List<PersonAgent>,
    /** Os prontos que a pessoa removeu, com os textos de fábrica. */
    val removed: List<AgentTemplate>,
    /** Os exemplos cujo nome ela ainda não usa. */
    val examples: List<AgentTemplate>,
    /** As skills que a pessoa instalou ou escreveu, por nome. */
    val skills: List<InstalledSkill>,
)

/**
 * A recusa ou a falha de uma chamada. [code] é o da recusa, quando o servidor manda um; [userText], o texto que ele escreveu
 * para a pessoa (só na recusa por dado sensível e nas do uso grátis).
 */
class PersonAgentsException(
    cause: Throwable,
    val code: String? = null,
    val userText: String? = null,
) : Exception(cause)

interface PersonAgentsRepository {
    suspend fun list(): PersonAgents

    suspend fun create(input: AgentInput): PersonAgent

    suspend fun update(
        id: String,
        input: AgentInput,
    ): PersonAgent

    suspend fun remove(id: String)

    /** O modelo de um agente; `null` tira o modelo próprio. */
    suspend fun setAgentModel(
        id: String,
        model: ModelSelection?,
    )

    /** As skills de um repositório do GitHub, sem instalar nada. */
    suspend fun availableSkills(source: String): AvailableSkills

    /** Instala a skill da pasta [path], na versão lida, ou troca por ela a que já estava. */
    suspend fun installSkill(
        source: String,
        commit: String,
        path: String,
    ): SkillInstallation

    /** Guarda a skill que a pessoa escreveu (ADR 0110). */
    suspend fun createSkill(text: SkillText): InstalledSkill

    /** Troca o texto inteiro de uma skill criada; o id é o mesmo. */
    suspend fun updateSkill(
        id: String,
        text: SkillText,
    ): InstalledSkill

    suspend fun removeSkill(id: String)

    /** Os arquivos de uma skill, o `SKILL.md` primeiro; [id] é o da instalada ou o do recurso do app. */
    suspend fun skillFiles(id: String): List<ReadableFile>

    /** Os arquivos com que todo agente deste acesso começa. */
    suspend fun accessFiles(access: AgentAccess): List<ReadableFile>

    /** O modelo do Roteador; `null` volta ao do app. */
    suspend fun setRouterModel(model: ModelSelection?)
}

/** O que o seletor deixa um agente escolher depende do que ele faz. */
val PersonAgentKind.pickerKind: PickerTargetKind
    get() =
        when (this) {
            PersonAgentKind.Receiver -> PickerTargetKind.Agent
            PersonAgentKind.Checker -> PickerTargetKind.Checker
            PersonAgentKind.Helper -> PickerTargetKind.Helper
        }
