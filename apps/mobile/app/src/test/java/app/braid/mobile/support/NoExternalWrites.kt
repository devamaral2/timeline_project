package app.braid.mobile.support

import app.braid.mobile.domain.externalwrite.ExternalWrite
import app.braid.mobile.domain.externalwrite.ExternalWriteDecision
import app.braid.mobile.domain.externalwrite.ExternalWriteFilter
import app.braid.mobile.domain.externalwrite.ExternalWriteRepository

/** Sem pedidos de aprovação: os testes das telas que não olham para eles. */
object NoExternalWrites : ExternalWriteRepository {
    override suspend fun list(filter: ExternalWriteFilter): List<ExternalWrite> = emptyList()

    override suspend fun decide(
        id: String,
        decision: ExternalWriteDecision,
    ): ExternalWrite = error("Sem pedidos para decidir.")
}
