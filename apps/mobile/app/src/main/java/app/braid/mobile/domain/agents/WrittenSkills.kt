package app.braid.mobile.domain.agents

import app.braid.mobile.domain.agentfile.splitFrontmatter
import java.text.Normalizer
import java.util.Locale

/*
 * As skills que a pessoa escreve na ficha (ADR 0110): as regras de `@repo/contracts` (agent-skills) e de
 * `lib/person-agents/written-skills.ts`, conferidas pelas fixtures `person-agent-rules`.
 */

/** O arquivo por onde o agente começa. */
const val SKILL_MAIN_FILE = "SKILL.md"

const val MAX_SKILL_NAME = 64
const val MAX_SKILL_DESCRIPTION = 1024
const val MAX_SKILL_INSTRUCTIONS = 20_000

private val MARKS = Regex("\\p{M}")
private val HYPHENS = Regex("[\\t\\n\\u000B\\f\\r\\p{Z}\\uFEFF-]+")
private val LINE_ENDS = Regex("\\r\\n?")

/** Os campos na ordem da tela: o foco vai ao primeiro com erro. O erro de [Form] não é de um campo e fica no pé. */
enum class SkillTextField(
    val code: String,
) {
    Name("name"),
    Description("description"),
    Instructions("instructions"),
    Form("form"),
}

/** O que a pessoa escreve; o app monta o `SKILL.md`. */
data class SkillText(
    val name: String = "",
    /** Quando usar: é por ela que o agente escolhe a skill. */
    val description: String = "",
    val instructions: String = "",
)

/** Escrita pela pessoa: não vem de repositório nenhum. */
val InstalledSkill.isCreated: Boolean get() = source.isEmpty()

/** O nome como o padrão das skills o aceita: "Notas da Versão" vira `notas-da-versao`. */
fun skillName(raw: String): String =
    Normalizer
        .normalize(raw.trimmed().trimStart('/'), Normalizer.Form.NFD)
        .replace(MARKS, "")
        .lowercase(Locale.ROOT)
        .replace(HYPHENS, "-")
        .removePrefix("-")
        .removeSuffix("-")

/** O texto como fica guardado. */
fun skillText(input: SkillText): SkillText =
    SkillText(
        name = skillName(input.name),
        description = oneLine(input.description),
        instructions = input.instructions.replace(LINE_ENDS, "\n").trimmed(),
    )

private fun isSkillName(name: String) = name.split("-").all { part -> part.isNotEmpty() && part.all { it in 'a'..'z' || it in '0'..'9' } }

/** O código do que falta ou passa do limite em cada campo de um texto já pronto para guardar. */
fun skillTextProblems(text: SkillText): Map<SkillTextField, String> {
    val name =
        when {
            text.name.isEmpty() -> "skill_name_required"
            !isSkillName(text.name) -> "skill_name_invalid"
            text.name.length > MAX_SKILL_NAME -> "skill_name_too_long"
            else -> null
        }
    val description =
        when {
            text.description.isEmpty() -> "skill_description_required"
            text.description.length > MAX_SKILL_DESCRIPTION -> "skill_description_too_long"
            else -> null
        }
    val instructions =
        when {
            text.instructions.isEmpty() -> "skill_instructions_required"
            text.instructions.length > MAX_SKILL_INSTRUCTIONS -> "skill_instructions_too_long"
            else -> null
        }
    return buildMap {
        name?.let { put(SkillTextField.Name, it) }
        description?.let { put(SkillTextField.Description, it) }
        instructions?.let { put(SkillTextField.Instructions, it) }
    }
}

private fun quoted(value: String) = "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"") + "\""

/** O `SKILL.md` que o agente lê. */
fun skillFileText(text: SkillText): String =
    "---\nname: ${quoted(text.name)}\ndescription: ${quoted(text.description)}\n---\n\n${text.instructions}\n"

/** O que impede de guardar, antes de perguntar ao servidor; [skillId] é a skill em edição. */
fun skillTextErrors(
    input: SkillText,
    skillId: String?,
    skills: List<InstalledSkill>,
): Map<SkillTextField, String> {
    val text = skillText(input)
    val errors = skillTextProblems(text).mapValues { (_, code) -> skillErrorText(code) }
    val taken = text.name in APP_SKILL_NAMES || skills.any { it.id != skillId && it.name == text.name }
    return if (taken && SkillTextField.Name !in errors) errors + (SkillTextField.Name to AgentTexts.skillTaken(text.name)) else errors
}

/** A recusa do servidor ao lado do campo que a causou; a que não é de um campo vai ao pé da tela. */
fun skillTextRefusal(
    code: String?,
    name: String,
): Map<SkillTextField, String> {
    if (code == "skill_name_taken") return mapOf(SkillTextField.Name to AgentTexts.skillTaken(skillName(name)))
    val field = SkillTextField.entries.firstOrNull { code?.startsWith("skill_${it.code}_") == true } ?: SkillTextField.Form
    return mapOf(field to skillErrorText(code))
}

/** Os campos de uma skill criada, para editar: as instruções são o arquivo sem o cabeçalho. */
fun writtenText(
    skill: InstalledSkill,
    files: List<ReadableFile>,
): SkillText {
    val main = files.firstOrNull { it.path == SKILL_MAIN_FILE }?.content.orEmpty()
    return SkillText(skill.name, skill.description, splitFrontmatter(main).body.trimmed())
}
