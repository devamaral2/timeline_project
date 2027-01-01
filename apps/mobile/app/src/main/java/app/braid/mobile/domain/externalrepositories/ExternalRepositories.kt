package app.braid.mobile.domain.externalrepositories

import app.braid.mobile.domain.machinefolders.webTrim
import java.text.Collator
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/** Um repositório em que o agente trabalha sozinho (ADR 0095). [isPublic] nulo: não deu para conferir. */
data class ChosenRepository(
    /** `dono/nome`, em minúsculas. */
    val repository: String,
    val isPublic: Boolean?,
    val createdAt: Instant,
)

/** Uma permissão dada pelo "sempre permitir": uma operação num repositório. */
data class WritePermission(
    val service: String,
    val operation: String,
    val target: String,
    /** O nome da operação como a pessoa o lê, escrito pela API. */
    val action: String,
    val isPublic: Boolean?,
    val createdAt: Instant,
    /** A operação é da linha "Livre": o repositório escolhido também a libera. */
    val freeLine: Boolean,
)

private val OWNER = Regex("[A-Za-z0-9][A-Za-z0-9_-]{0,38}")
private val REPOSITORY = Regex("[A-Za-z0-9._-]{1,100}")

/** O `githubRepository` do contrato: `dono/nome` em minúsculas, ou nada. */
fun githubRepository(
    owner: String,
    name: String,
): String? {
    if (!OWNER.matches(owner) || !REPOSITORY.matches(name) || name == "." || name == "..") return null
    return "$owner/$name".lowercase(Locale.ROOT)
}

private val PAGE_ADDRESS = Regex("^(?:https?://)?(?:www\\.)?github\\.com/(.+)$", RegexOption.IGNORE_CASE)
private val CLONE_ADDRESS = Regex("^(?:ssh://)?git@github\\.com[:/](.+)$", RegexOption.IGNORE_CASE)
private val GIT_SUFFIX = Regex("\\.git$", RegexOption.IGNORE_CASE)
private val QUERY_OR_FRAGMENT = Regex("[?#]")

/**
 * O `githubRepositoryFrom` do contrato: o repositório que a pessoa escreveu ou colou, `dono/nome`, o endereço da página dele no
 * GitHub ou o de clonar (https ou ssh). O que vem depois do nome no endereço da página (`/tree/main`) se ignora; outro serviço, ou
 * o que não é um repositório, é nada.
 */
fun githubRepositoryFrom(text: String): String? {
    val value = text.webTrim()
    val address = PAGE_ADDRESS.find(value)?.groupValues?.get(1) ?: CLONE_ADDRESS.find(value)?.groupValues?.get(1)
    val parts = (address?.split(QUERY_OR_FRAGMENT)?.first() ?: value).split("/")
    if (address == null && parts.size > 2) return null
    val repository = parts.getOrNull(1) ?: return null
    return githubRepository(parts[0], if (address == null) repository else repository.replace(GIT_SUFFIX, ""))
}

/** Uma linha de "O que o agente faz no GitHub sem perguntar": o repositório em que ele trabalha sozinho ou uma operação sempre permitida. */
data class GrantRow(
    val key: String,
    /** O que se libera, como a pessoa o lê. */
    val action: String,
    val repository: String,
    val createdAt: Instant,
    val isPublic: Boolean?,
    /** Remover só esta linha não faz o agente voltar a perguntar: o repositório também está liberado. */
    val stillChosen: Boolean,
    /** A permissão que a linha remove; nula na linha do repositório. */
    val permission: WritePermission?,
)

private val NAME_ORDER: Collator = Collator.getInstance(Locale.forLanguageTag("pt-BR"))

/** As linhas de [repositories] (por nome) e depois as de [permissions], na ordem da API. */
fun grantRows(
    repositories: List<ChosenRepository>,
    permissions: List<WritePermission>,
): List<GrantRow> =
    repositories.sortedWith { left, right -> NAME_ORDER.compare(left.repository, right.repository) }.map {
        GrantRow(
            key = "chosen/${it.repository}",
            action = RepositoryTexts.CHOSEN_ACTION,
            repository = it.repository,
            createdAt = it.createdAt,
            isPublic = it.isPublic,
            stillChosen = false,
            permission = null,
        )
    } +
        permissions.map { permission ->
            GrantRow(
                key = "${permission.service}/${permission.operation}/${permission.target}",
                action = permission.action,
                repository = permission.target,
                createdAt = permission.createdAt,
                isPublic = permission.isPublic,
                stillChosen = permission.freeLine && repositories.any { it.repository == permission.target },
                permission = permission,
            )
        }

private val DAY = DateTimeFormatter.ofPattern("dd/MM/yyyy", Locale.ROOT)

/** O dia em que a permissão foi dada, no fuso de quem olha. */
fun permissionDay(
    createdAt: Instant,
    zone: ZoneId,
): String = DAY.format(createdAt.atZone(zone))

/** As rotas do que o agente faz no GitHub sem perguntar: os repositórios em que trabalha sozinho e as permissões. Todas exigem a sessão da pessoa. */
interface ExternalRepositoriesRepository {
    suspend fun chosen(): List<ChosenRepository>

    suspend fun permissions(): List<WritePermission>

    /**
     * Deixa o agente trabalhar sozinho em `dono/nome`. [confirmed]: a pessoa leu o aviso. Sem ele, o público (ou o que não deu
     * para conferir) não é gravado: [RepositoryConfirmationException].
     */
    suspend fun choose(
        repository: String,
        confirmed: Boolean,
    ): ChosenRepository

    suspend fun remove(repository: String)

    /** Remover vale para a próxima ação, também numa execução em andamento. */
    suspend fun revoke(permission: WritePermission)
}

/** Por que o repositório pede confirmação: é público, ou não deu para conferir. [code] é o do 409 do contrato. */
enum class RepositoryWarning(
    val code: String,
) {
    Public("public_repository"),
    Unknown("repository_visibility_unknown"),
    ;

    companion object {
        fun fromCode(code: String?): RepositoryWarning? = entries.firstOrNull { it.code == code }
    }
}

/** Falta a pessoa confirmar o aviso do repositório (ao escolher ou ao "sempre permitir"): nada foi gravado. */
class RepositoryConfirmationException(
    val warning: RepositoryWarning,
    cause: Throwable,
) : Exception(cause)

/** A sessão acabou e a renovação não a trouxe de volta. */
class RepositoriesSessionExpiredException(
    cause: Throwable,
) : Exception(cause)
