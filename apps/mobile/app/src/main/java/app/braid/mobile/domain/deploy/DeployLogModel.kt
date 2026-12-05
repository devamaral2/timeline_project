package app.braid.mobile.domain.deploy

import java.time.Instant

/** De quanto em quanto tempo a tela relê o log da etapa que roda (`DEPLOY_LOG_POLL_MS` do web). */
const val DEPLOY_LOG_POLL_MS = 2_000L

/** O que a tela diz no lugar do trecho que o teto de tamanho do log cortou. */
const val DEPLOY_LOG_CUT_MARK = "[… trecho cortado pelo limite de tamanho do log …]"

const val DEPLOY_LOG_REMOVED_TEXT = "Log removido"
const val DEPLOY_LOG_NOT_STARTED_TEXT = "Sem log ainda. A etapa começa quando a anterior terminar."
const val DEPLOY_LOG_EMPTY_TEXT = "Sem log ainda."
const val DEPLOY_LOG_SKIPPED_TEXT = "Etapa pulada."

/** Um pedaço do log como a API o guarda (`DeployStepLogChunk`): o deslocamento em bytes, o tamanho, o texto e a chegada ao Braid. */
data class DeployLogChunk(
    val offset: Long,
    val bytes: Long,
    val text: String,
    val receivedAt: Instant,
)

/** `DeployStepLogRead`: o que `GET /api/tasks/{taskId}/deploy/steps/{stepId}/log?offset=N` devolveu. */
data class DeployLogRead(
    val chunks: List<DeployLogChunk>,
    val nextOffset: Long,
    val cut: Boolean,
    val running: Boolean,
    val removed: Boolean,
)

/** O log que a tela já leu de uma etapa: os pedaços, de onde a próxima leitura continua, se o teto cortou algo e se a retenção apagou o texto. */
data class DeployLogState(
    val chunks: List<DeployLogChunk> = emptyList(),
    val nextOffset: Long = 0,
    val cut: Boolean = false,
    val removed: Boolean = false,
)

/** Junta o que a API devolveu ao que a tela já tem: os pedaços novos entram no fim, o deslocamento avança. */
fun mergeDeployLog(
    state: DeployLogState,
    read: DeployLogRead,
): DeployLogState =
    DeployLogState(
        chunks = if (read.chunks.isEmpty()) state.chunks else state.chunks + read.chunks,
        nextOffset = read.nextOffset,
        cut = state.cut || read.cut,
        removed = state.removed || read.removed,
    )

/** Um trecho de uma linha do log, com o tom (a cor do terminal reduzida às cinco do tema). */
data class DeployLogSegment(
    val text: String,
    val tone: DeployLogTone,
)

/** Uma linha do log na tela: a hora de chegada (só na primeira linha de cada pedaço), os trechos com o tom e se é o aviso de corte. */
data class DeployLogLine(
    val time: String?,
    val segments: List<DeployLogSegment>,
    val cut: Boolean = false,
)

private class OpenLine(
    val time: String?,
    var segments: MutableList<DeployLogSegment> = mutableListOf(),
) {
    fun toLine() = DeployLogLine(time, segments.toList())
}

/**
 * As linhas do log, prontas para a tela, a partir dos pedaços lidos: porta de `deployLogLines` do web, conferida contra a
 * fixture `deploy-log-model`. [formatTime] recebe o instante de chegada do pedaço e devolve a hora que a coluna mostra.
 *
 * - A hora vai na primeira linha de cada pedaço; um pedaço que começa no meio de uma linha continua essa linha, sem hora.
 * - O terminal vale pelo log inteiro: a cor continua no pedaço seguinte e um escape partido entre dois pedaços se lê inteiro.
 *   O retorno de carro deixa só o último trecho da linha. O `\n` final não cria linha vazia.
 * - Onde o deslocamento salta (o teto cortou o meio) entra uma linha de aviso ([DeployLogLine.cut]) e o terminal recomeça no padrão.
 */
fun deployLogLines(
    chunks: List<DeployLogChunk>,
    formatTime: (Instant) -> String,
): List<DeployLogLine> {
    val lines = mutableListOf<DeployLogLine>()
    var open: OpenLine? = null
    var ansi = INITIAL_ANSI_STATE
    var end = 0L

    // Já passou algum pedaço (mesmo que só de escapes, sem linha visível): só então um salto do deslocamento é corte.
    var seen = false

    for (chunk in chunks) {
        if (chunk.offset > end && seen) {
            open?.let { lines += it.toLine() }
            open = null
            lines += DeployLogLine(time = null, segments = listOf(DeployLogSegment(DEPLOY_LOG_CUT_MARK, DeployLogTone.Dim)), cut = true)
            ansi = INITIAL_ANSI_STATE
        }
        seen = true
        end = chunk.offset + chunk.bytes
        var time: String? = if (open != null) null else formatTime(chunk.receivedAt)
        val read = readAnsi(ansi, chunk.text)
        ansi = read.state
        for (piece in read.pieces) {
            if (piece is AnsiPiece.Return) {
                open?.segments = mutableListOf()
                continue
            }
            val line = open ?: OpenLine(time).also { open = it }
            time = null
            if (piece is AnsiPiece.Newline) {
                lines += line.toLine()
                open = null
                continue
            }
            val text = piece as AnsiPiece.Text
            val last = line.segments.lastOrNull()
            if (last != null && last.tone == text.tone) {
                line.segments[line.segments.lastIndex] = DeployLogSegment(last.text + text.text, text.tone)
            } else {
                line.segments += DeployLogSegment(text.text, text.tone)
            }
        }
    }
    open?.let { if (it.segments.isNotEmpty()) lines += it.toLine() }
    return lines
}

/**
 * O que o corpo do log diz quando não há texto, pelo estado da etapa: na fila, pulada (com a observação do pipeline), rodando
 * sem saída ainda ou terminada sem log (as duas dizem "Sem log ainda.").
 */
fun deployLogEmptyMessage(step: DeployStep): String =
    when (step.state) {
        DeployStepState.Pending -> DEPLOY_LOG_NOT_STARTED_TEXT
        DeployStepState.Skipped -> step.remark?.takeIf { it.isNotEmpty() } ?: DEPLOY_LOG_SKIPPED_TEXT
        else -> DEPLOY_LOG_EMPTY_TEXT
    }

/** "Ao vivo": só enquanto a etapa roda e a última leitura do log (`null` antes da primeira) não disse que ela parou. */
fun isDeployLogLive(
    step: DeployStep,
    readSaysRunning: Boolean?,
): Boolean = step.state == DeployStepState.Running && readSaysRunning != false

/**
 * A tela segue lendo o log da etapa enquanto ela roda (pelo instantâneo ou pela última leitura) e, depois que ela termina,
 * até ter lido o que o instantâneo declara em `logBytes`: o fim do log pode chegar depois do estado. Com o texto removido
 * pela retenção não há mais o que ler.
 */
fun keepsReadingDeployLog(
    step: DeployStep,
    state: DeployLogState,
    readSaysRunning: Boolean,
): Boolean {
    if (state.removed) return false
    return step.state == DeployStepState.Running || readSaysRunning || state.nextOffset < step.logBytes
}

/**
 * O que o corpo diz quando não há linhas (`logMessage` do painel web). Com texto não há mensagem; removido diz "Log removido";
 * na fila e pulada a mensagem vem do estado; nos demais, só depois da primeira leitura que não falhou, para não anunciar
 * "sem log" antes de saber.
 */
fun deployLogMessage(
    step: DeployStep,
    state: DeployLogState,
    loaded: Boolean,
    failed: Boolean,
    hasLines: Boolean,
): String? {
    if (hasLines) return null
    if (state.removed) return DEPLOY_LOG_REMOVED_TEXT
    val known = step.state == DeployStepState.Pending || step.state == DeployStepState.Skipped || (loaded && !failed)
    return if (known) deployLogEmptyMessage(step) else null
}

/**
 * Seguir automaticamente: nasce ligado; rolar para cima (com algo acima para ver) desliga; ligar leva ao fim e desligar solta a
 * vista; "Ir para o final" volta ao fim e liga. Sem estado próprio: o painel guarda o valor.
 */
object DeployLogFollow {
    const val INITIAL = true

    /** O arrasto do dedo [deltaY] (positivo desce, ou seja, rola para cima) desliga o seguir se havia conteúdo acima. */
    fun afterUserScroll(
        follow: Boolean,
        deltaY: Float,
        canScrollBackward: Boolean,
    ): Boolean = if (deltaY > 0f && canScrollBackward) false else follow

    fun afterToggle(follow: Boolean): Boolean = !follow

    /** "Ir para o final" sempre liga o seguir, estivesse como estivesse. */
    fun afterJumpToEnd(): Boolean = true
}
