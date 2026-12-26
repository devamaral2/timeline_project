package app.braid.mobile.domain.externalwrite

/*
 * O pedido de aprovação de uma escrita num serviço externo com a chave da pessoa (ADR 0095), como a API o entrega. Tudo o
 * que o cartão diz é montado pelo worker a partir dos parâmetros e é texto puro.
 */

/** As situações do `externalWriteStatus` do contrato. */
enum class ExternalWriteStatus(
    val code: String,
) {
    Pending("pending"),
    Approved("approved"),
    Executing("executing"),
    Done("done"),
    Rejected("rejected"),
    Failed("failed"),
    Unknown("unknown"),
    Expired("expired"),
    ;

    /** O sim foi dado e o worker ainda não terminou: o cartão é relido. */
    val running: Boolean get() = this == Approved || this == Executing

    /** Ainda há o que acontecer: a decisão da pessoa ou a execução. */
    val open: Boolean get() = this == Pending || running

    companion object {
        /** Uma situação que este app não conhece nunca vira "aguardando", que mostraria os botões. */
        fun fromCode(code: String): ExternalWriteStatus = entries.firstOrNull { it.code == code } ?: Unknown
    }
}

/** Um parâmetro da chamada, com o nome que a pessoa lê; o [value] vai inteiro. */
data class ExternalWriteField(
    val label: String,
    val value: String,
)

/** O que "Sempre permitir neste repositório" liberaria. */
data class AlwaysAllow(
    val action: String,
    val target: String,
)

data class ExternalWrite(
    val id: String,
    val runId: String,
    val threadId: String,
    val service: String,
    val status: ExternalWriteStatus,
    /** A execução leu conteúdo de fora antes de pedir (ADR 0082). */
    val readOutside: Boolean,
    val action: String,
    val fields: List<ExternalWriteField>,
    /** O que o serviço respondeu, ou por que a ação não rodou. */
    val detail: String? = null,
    /** Só quando a pessoa pode "sempre permitir" o que o pedido faz. */
    val alwaysAllow: AlwaysAllow? = null,
)

/** De qual execução ou de qual conversa são os pedidos, ou só os que esperam a pessoa, de qualquer uma. */
sealed interface ExternalWriteFilter {
    data class Run(
        val runId: String,
    ) : ExternalWriteFilter

    data class Thread(
        val threadId: String,
    ) : ExternalWriteFilter

    data object Pending : ExternalWriteFilter
}

/** [AllowConfirmed] é o "sempre permitir" com o aviso do repositório público lido. */
enum class ExternalWriteDecision { Approve, Reject, Allow, AllowConfirmed }

/** Por que o "sempre permitir" pede confirmação: o repositório é público, ou não deu para conferir. */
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

/** A API recusou a decisão porque o pedido já tinha sido decidido ou não vale mais (409). */
class ExternalWriteStaleException(
    cause: Throwable,
) : Exception(cause)

/** Falta a pessoa confirmar o aviso do repositório: nada foi gravado. */
class RepositoryConfirmationException(
    val warning: RepositoryWarning,
    cause: Throwable,
) : Exception(cause)

interface ExternalWriteRepository {
    /** Os pedidos do filtro, do mais antigo para o mais novo. */
    suspend fun list(filter: ExternalWriteFilter): List<ExternalWrite>

    /** Grava a resposta da pessoa; quem executa o aprovado é o worker. */
    suspend fun decide(
        id: String,
        decision: ExternalWriteDecision,
    ): ExternalWrite

    /** Sem pedidos: os testes das telas que não olham para eles. */
    object None : ExternalWriteRepository {
        override suspend fun list(filter: ExternalWriteFilter): List<ExternalWrite> = emptyList()

        override suspend fun decide(
            id: String,
            decision: ExternalWriteDecision,
        ): ExternalWrite = error("Sem pedidos para decidir.")
    }
}

/** A identidade do turno que o sistema abre depois dos pedidos da execução [runId] (`continuationTurnId` do contrato). */
fun continuationTurnId(runId: String): String = "$CONTINUATION_PREFIX$runId"

const val CONTINUATION_PREFIX = "external-writes:"

/** Quantos pedidos esperam a pessoa, por [key] (a thread ou a execução). */
fun List<ExternalWrite>.waitingBy(key: (ExternalWrite) -> String): Map<String, Int> =
    filter { it.status == ExternalWriteStatus.Pending }.groupingBy(key).eachCount()
