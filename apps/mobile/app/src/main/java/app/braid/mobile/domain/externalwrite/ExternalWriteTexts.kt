package app.braid.mobile.domain.externalwrite

import app.braid.mobile.domain.externalrepositories.RepositoryWarning

/*
 * Os textos e as regras do cartão, iguais aos de `apps/web/src/lib/external-writes/texts.ts`; a fixture
 * `external-writes-texts` confere.
 */

private val SERVICE_NAMES = mapOf("github" to "GitHub")

private fun serviceName(service: String): String = SERVICE_NAMES[service] ?: service

fun eyebrowText(service: String): String = "Pedido de aprovação · ${serviceName(service)}"

/** O nome da situação depois de decidida; nulo em [ExternalWriteStatus.Pending], que mostra os botões. */
fun ExternalWrite.statusText(): String? =
    when (status) {
        ExternalWriteStatus.Pending -> null
        ExternalWriteStatus.Approved, ExternalWriteStatus.Executing -> "Aprovado. Executando…"
        ExternalWriteStatus.Done -> "Concluído"
        ExternalWriteStatus.Rejected -> "Recusado. Nada foi enviado."
        ExternalWriteStatus.Failed -> "Falhou"
        ExternalWriteStatus.Unknown -> "Resultado desconhecido: confira no ${serviceName(service)} antes de pedir de novo."
        // Com motivo é o anulado (execução cancelada, conversa apagada), que não venceu pelo prazo.
        ExternalWriteStatus.Expired -> if (detail.isNullOrEmpty()) "Venceu sem resposta. Nada foi enviado." else "Não vale mais."
    }

const val READ_OUTSIDE_WARNING = "O agente leu conteúdo de fora antes de pedir isto. Confira o destino e o texto antes de aprovar."

val RepositoryWarning.text: String
    get() =
        when (this) {
            RepositoryWarning.Public -> "O repositório é público: o agente poderá fazer isto nele sem perguntar."
            RepositoryWarning.Unknown ->
                "Não deu para conferir se o repositório é público. Se for, o agente poderá fazer isto nele sem perguntar."
        }

fun alwaysAllowHint(allow: AlwaysAllow): String =
    "Sempre permitir libera “${allow.action}” em ${allow.target}, sem perguntar de novo. " +
        "Dá para desfazer em Configurações › Repositórios."

const val NOTHING_ALLOWED_TEXT = "Este pedido de aprovação já tinha sido decidido: nada novo foi liberado."
const val DECISION_FAILED_TEXT = "Não foi possível registrar a sua resposta. Tente de novo."
const val WRITES_LOAD_FAILED_TEXT = "Não foi possível carregar os pedidos de aprovação."

fun awaitingApprovalText(count: Int): String = if (count == 1) "Pedido aguardando aprovação" else "$count pedidos aguardando aprovação"

private const val LONG_VALUE_CHARS = 280
private const val LONG_VALUE_LINES = 6

/** Acima disto o valor começa recolhido; "Ver tudo" o abre. */
fun isLongValue(value: String): Boolean = value.length > LONG_VALUE_CHARS || value.count { it == '\n' } >= LONG_VALUE_LINES
