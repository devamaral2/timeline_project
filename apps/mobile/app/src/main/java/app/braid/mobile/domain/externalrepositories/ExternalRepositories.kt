package app.braid.mobile.domain.externalrepositories

import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/** Um repositório em que o agente trabalha sozinho. [isPublic] nulo: não deu para conferir. */
data class ChosenRepository(
    /** `dono/nome`, em minúsculas. */
    val repository: String,
    val isPublic: Boolean?,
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

private val DAY = DateTimeFormatter.ofPattern("dd/MM/yyyy", Locale.ROOT)

/** O dia em que a permissão foi dada, no fuso de quem olha. */
fun permissionDay(
    createdAt: Instant,
    zone: ZoneId,
): String = DAY.format(createdAt.atZone(zone))

/** As rotas dos repositórios escolhidos e das permissões. Todas exigem a sessão da pessoa. */
interface ExternalRepositoriesRepository {
    suspend fun chosen(): List<ChosenRepository>

    suspend fun permissions(): List<WritePermission>

    /**
     * Escolhe `dono/nome`. [confirmed]: a pessoa leu o aviso. Sem ele, o público (ou o que não deu para conferir) não é
     * gravado: [RepositoryConfirmationException].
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
