package app.braid.mobile.domain.request

import java.util.Locale

/** O limite do texto da edição por IA (de um item ou de um arquivo de agente). O do chat é [CHAT_TEXT_MAX_LENGTH]. */
const val PROMPT_MAX_LENGTH = 4000

/** O limite de uma mensagem do chat, o do contrato (`CHAT_TEXT_MAX_LENGTH`): cabe uma tabela colada. */
const val CHAT_TEXT_MAX_LENGTH = 12_000

private val CHAT_TEXT_CUT_NOTICE =
    String.format(Locale.forLanguageTag("pt-BR"), "O texto foi cortado: o limite é de %,d caracteres.", CHAT_TEXT_MAX_LENGTH)

/**
 * O que o campo do chat guarda de um texto: até um caractere além do limite, que é o sinal do corte (e uma colagem enorme
 * não vai para o estado salvo da tela).
 */
fun keepChatText(text: String): String = text.take(CHAT_TEXT_MAX_LENGTH + 1)

/** O que o campo do chat mostra e envia do que guardou. */
fun shownChatText(kept: String): String = kept.take(CHAT_TEXT_MAX_LENGTH)

/** O aviso do campo do chat; nulo enquanto o texto cabe. */
fun chatTextCutNotice(kept: String): String? = CHAT_TEXT_CUT_NOTICE.takeIf { kept.length > CHAT_TEXT_MAX_LENGTH }

/** O texto recusado de volta ao campo do chat, antes do que a pessoa escreveu depois. */
fun restoreRefused(
    current: String,
    refused: String,
): String = if (current.isBlank()) refused else joinTranscript(refused, current)

/** O campo com o que o microfone ouviu acrescentado ao que já estava escrito, sem cortar: cada campo corta no seu limite. */
fun joinTranscript(
    current: String,
    transcript: String,
): String = if (current.isNotEmpty()) "$current $transcript" else transcript

/** [joinTranscript] dentro do limite da edição por IA. */
fun appendTranscript(
    current: String,
    transcript: String,
): String = joinTranscript(current, transcript).take(PROMPT_MAX_LENGTH)
