package app.braid.mobile.domain.request

// A recusa por dado sensível (porte de `sensitive-data.ts` dos contratos; as frases geradas o conferem). Na conversa, nas
// barras de edição e no formulário o app mostra o texto que o servidor escreveu; só o erro cru de uma execução é
// traduzido aqui.

const val SENSITIVE_DATA_CODE = "sensitive_data"

private val SUBJECTS =
    mapOf(
        "private_key" to "uma chave privada",
        "api_key" to "uma chave de acesso",
        "url_credentials" to "um endereço com senha",
        "card" to "um número de cartão",
        "cpf" to "um CPF",
        "password" to "uma senha",
        "pin" to "um PIN",
        "verification_code" to "um código de verificação",
    )

private fun refusalLead(kind: String?): String {
    val what = SUBJECTS[kind] ?: "uma senha, uma chave ou um dado pessoal"
    return "Você está compartilhando um dado sensível ($what), e foi por isso que o pedido foi barrado."
}

/** A recusa da API: o pedido foi barrado antes de qualquer envio, então nada foi enviado nem gravado. */
fun sensitiveDataText(kind: String? = null): String = "${refusalLead(kind)} Nada foi enviado nem gravado: tire o dado e tente de novo."

/** A recusa depois do envio (worker): a API já gravou o pedido, o texto ficou na conversa. */
fun sensitiveDataSavedText(kind: String? = null): String = "${refusalLead(kind)} O texto ficou na conversa: tire o dado e envie de novo."

/** O botão da recusa no chat: a pessoa leu o aviso e envia a mesma mensagem assim mesmo (`allowSensitive`). */
const val SENSITIVE_DATA_SEND_ANYWAY = "Enviar mesmo assim"

/** Sem o tipo, quem recusou foi a roteadora: o texto já saiu do aparelho e ficou na conversa. */
private const val UNTYPED_KIND = "other"
private const val ROUTER_TEXT =
    "Você está compartilhando um dado sensível, e foi por isso que o pedido foi barrado. O texto ficou na conversa: tire o dado e envie de novo."

/** O texto de uma execução que o worker recusou (`sensitive_data: ... (tipo)`); `null` para qualquer outro erro. */
fun sensitiveDataRunText(error: String?): String? {
    if (error == null || !error.startsWith("$SENSITIVE_DATA_CODE:")) return null
    if (error.endsWith("($UNTYPED_KIND)")) return ROUTER_TEXT
    return sensitiveDataSavedText(SUBJECTS.keys.firstOrNull { error.endsWith("($it)") })
}
