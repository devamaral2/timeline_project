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

fun sensitiveDataText(kind: String? = null): String {
    val what = SUBJECTS[kind] ?: "uma senha, uma chave ou um dado pessoal"
    return "Seu pedido parece ter $what. Nada foi enviado nem gravado: tire o dado e tente de novo."
}

/** O texto de uma execução que o worker recusou (`sensitive_data: ... (tipo)`); `null` para qualquer outro erro. */
fun sensitiveDataRunText(error: String?): String? {
    if (error == null || !error.startsWith("$SENSITIVE_DATA_CODE:")) return null
    return sensitiveDataText(SUBJECTS.keys.firstOrNull { error.endsWith("($it)") })
}
