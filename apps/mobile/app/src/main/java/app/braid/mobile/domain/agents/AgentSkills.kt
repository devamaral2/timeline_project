package app.braid.mobile.domain.agents

/*
 * As skills que a pessoa instala do GitHub (ADR 0097): os modelos de `@repo/contracts` (agent-skills) e as regras de
 * `lib/person-agents/skills.ts`, conferidas pelas fixtures `person-agent-rules`.
 */

/** O maior endereço que a pessoa escreve. */
const val MAX_SKILL_SOURCE = 300

/** De onde começar, para quem ainda não tem um repositório em mente. */
val SKILL_SOURCES = listOf("anthropics/skills", "vercel-labs/agent-skills")

/** O que a tela mostra de uma skill, instalada ou não. */
interface SkillTexts {
    /** O nome que a própria skill declara; é por ele que o agente a chama. */
    val name: String
    val description: String

    /** O texto naquela versão, no GitHub. */
    val url: String

    /** A própria skill pede que só se use quando a pessoa a citar. */
    val onlyWhenAsked: Boolean

    /** Traz programas para rodar: só serve ao agente que tem o computador. */
    val needsComputer: Boolean
}

data class InstalledSkill(
    val id: String,
    override val name: String,
    override val description: String,
    /** `dono/repositório`, no GitHub; vazio na que a pessoa escreveu ([isCreated]). */
    val source: String,
    override val url: String,
    override val onlyWhenAsked: Boolean,
    override val needsComputer: Boolean,
) : SkillTexts

/** [New] dá para instalar; [Installed] já está; [Update] está noutra versão; [App] já vem com o app. */
enum class SkillState(
    val code: String,
) {
    New("new"),
    Installed("installed"),
    Update("update"),
    App("app"),
}

data class AvailableSkill(
    /** A pasta da skill no repositório; vazia quando ele inteiro é a skill. */
    val path: String,
    val state: SkillState,
    override val name: String,
    override val description: String,
    override val url: String,
    override val onlyWhenAsked: Boolean,
    override val needsComputer: Boolean,
) : SkillTexts

/** As skills de um repositório; instalar usa exatamente a versão lida ([commit]). */
data class AvailableSkills(
    val source: String,
    val commit: String,
    val skills: List<AvailableSkill>,
)

data class SkillInstallation(
    val skill: InstalledSkill,
    /** Quantos arquivos de apoio ficaram de fora: imagens, links e textos grandes demais. */
    val skippedFiles: Int,
)

private fun usable(
    access: AgentAccess,
    skill: SkillTexts,
) = access == AgentAccess.AppWebAndCode || !skill.needsComputer

/** As instaladas que este acesso pode ligar: a que traz programas só serve a quem tem o computador. */
fun skillsFor(
    access: AgentAccess,
    skills: List<InstalledSkill>,
): List<InstalledSkill> = skills.filter { usable(access, it) }

/** O que a linha oferece: um botão, ou só o texto de por que não há o que fazer. */
data class SkillAction(
    val text: String,
    val installs: Boolean,
)

fun skillAction(state: SkillState): SkillAction =
    when (state) {
        SkillState.New -> SkillAction(AgentTexts.INSTALL, installs = true)
        SkillState.Update -> SkillAction(AgentTexts.UPDATE_SKILL, installs = true)
        SkillState.Installed -> SkillAction(AgentTexts.SKILL_INSTALLED, installs = false)
        SkillState.App -> SkillAction(AgentTexts.SKILL_FROM_APP, installs = false)
    }

/** O que vale saber da skill antes de instalar. */
fun skillWarnings(skill: SkillTexts): List<String> =
    listOfNotNull(
        AgentTexts.SKILL_NEEDS_COMPUTER.takeIf { skill.needsComputer },
        AgentTexts.SKILL_ONLY_WHEN_ASKED.takeIf { skill.onlyWhenAsked },
    )

/** A skill nova já entra ligada no rascunho aberto; a atualizada fica como estava em cada agente. */
fun withInstalled(
    draft: AgentDraft,
    installation: SkillInstallation,
    before: SkillState,
): AgentDraft {
    val skill = installation.skill
    if (before == SkillState.Update || !usable(draft.access, skill) || skill.id in draft.skills) return draft
    return draft.copy(skills = draft.skills + skill.id)
}

/** O que a tela diz depois de instalar. */
fun installNotice(
    access: AgentAccess,
    installation: SkillInstallation,
    before: SkillState,
): String {
    val name = installation.skill.name
    val done =
        when {
            before == SkillState.Update -> AgentTexts.updated(name)
            usable(access, installation.skill) -> AgentTexts.installedOn(name)
            else -> AgentTexts.installedOff(name)
        }
    val skipped = installation.skippedFiles
    return if (skipped > 0) "$done ${AgentTexts.skippedFiles("$skipped")}" else done
}

/** O texto de cada recusa (`SKILL_ERROR_MESSAGES`). */
val SKILL_ERRORS: Map<String, String> =
    mapOf(
        "skill_source_invalid" to "Escreva dono/repositório ou cole o endereço do GitHub.",
        "skill_source_not_found" to "Não achei esse repositório. Confira o nome e se ele é público.",
        "skill_none_found" to "Não achei nenhuma skill aí. Uma skill é uma pasta com o arquivo SKILL.md.",
        "skill_repository_too_large" to "Esse repositório é grande demais para ler inteiro. Cole o endereço da pasta da skill.",
        "skill_invalid" to "Essa skill não tem nome ou descrição válidos, então não dá para instalar.",
        "skill_too_large" to "Essa skill é grande demais para instalar.",
        "skill_name_taken" to "Já há uma skill com esse nome. Remova a outra antes de instalar esta.",
        "skill_limit_reached" to "Você já tem 50 skills instaladas ou criadas, o máximo permitido.",
        "skill_github_busy" to "O GitHub pediu para esperar. Tente de novo em alguns minutos.",
        "skill_github_unavailable" to "Não consegui falar com o GitHub. Tente de novo.",
        "skill_name_required" to "Escreva o nome.",
        "skill_name_invalid" to "Use letras, números e hífen.",
        "skill_name_too_long" to "O nome tem no máximo 64 caracteres.",
        "skill_description_required" to "Escreva quando o agente deve usar a skill.",
        "skill_description_too_long" to "A descrição tem no máximo 1.024 caracteres.",
        "skill_instructions_required" to "Escreva o que o agente faz com esta skill.",
        "skill_instructions_too_long" to "As instruções têm no máximo 20.000 caracteres.",
        "skill_not_editable" to "Só dá para editar uma skill que você criou.",
    )

/** A recusa do servidor em palavras da tela. */
fun skillErrorText(code: String?): String = SKILL_ERRORS[code] ?: AgentTexts.SKILL_FAILED
