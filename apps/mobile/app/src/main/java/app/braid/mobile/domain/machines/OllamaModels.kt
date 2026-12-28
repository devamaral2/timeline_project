package app.braid.mobile.domain.machines

import java.math.BigDecimal
import java.math.RoundingMode
import kotlin.math.floor

/*
 * A busca de outros modelos na biblioteca do Ollama (ADR 0100), como a `lib/machines/ollama.ts` do web e o `ollama-models.ts` do
 * contrato, conferida pelas fixtures `machines-ollama-*`. A pessoa escolhe a família e depois a versão; o que baixa entra na lista
 * do computador como qualquer outro modelo.
 */

/** O que a pessoa para de digitar antes de a busca sair: o `TYPING_MS` do `ollama-search.tsx`. */
const val OLLAMA_TYPING_MS = 400L

/** Quantas versões aparecem antes de a pessoa pedir as outras. */
const val FIRST_VERSIONS = 6

/** O texto mínimo e o máximo de uma busca: `MIN_OLLAMA_QUERY` e `MAX_OLLAMA_QUERY` do contrato. */
const val MIN_OLLAMA_QUERY = 2
const val MAX_OLLAMA_QUERY = 60

private const val MILLION = 1e6
private const val THOUSAND = 1e3
private const val SHORT_BELOW = 10

/** `nome` (biblioteca oficial) ou `dono/nome` (publicado por alguém): o `OLLAMA_NAME_PATTERN` do contrato. */
private val OLLAMA_NAME = Regex("^(?:[A-Za-z0-9][A-Za-z0-9_-]{0,38}/)?[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")

/** A versão de um modelo ("8b", "0.8b-q8_0", "latest"): o `OLLAMA_TAG_PATTERN` do contrato. */
private val OLLAMA_TAG = Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")

/** O `\s` do JS, que o regex do Android não tem. */
private val SPACES = Regex("[\\s\\p{Z}\\uFEFF]+")

/** Uma família da biblioteca do Ollama, com as versões a escolher em [OllamaTags]. */
data class OllamaModel(
    val name: String,
    /** O que o Ollama diz do modelo, em inglês; nulo quando não diz nada. */
    val description: String?,
    /** Os tamanhos anunciados ("4b", "8b"), na ordem do Ollama; vazio quando há um só. */
    val sizes: List<String>,
    /** Quantas vezes foi baixado; nulo quando o Ollama não diz. */
    val downloads: Long?,
)

/** Uma versão que dá para baixar: o [id] é o do modelo depois de baixado, para a tela saber se ele já está no computador. */
data class OllamaTag(
    val tag: String,
    val id: String,
    /** O tamanho do download, como o Ollama o anuncia (arredondado). */
    val bytes: Long,
    val ramGb: Int,
)

data class OllamaTags(
    val name: String,
    val tags: List<OllamaTag>,
)

/** O id é o de um modelo do Ollama (`ollama~qwen3~8b`, `ollama~dono~nome~versao`): o `ollamaModelRef` do contrato não é nulo. */
fun isOllamaModelId(id: String): Boolean {
    val pieces = id.split("~")
    if (pieces.size < 3 || pieces.first() != "ollama") return false
    val tag = pieces.last()
    val name = pieces.drop(1).dropLast(1).joinToString("/")
    return OLLAMA_NAME.matches(name) && OLLAMA_TAG.matches(tag)
}

/** O texto da busca sem as pontas e com um espaço só entre as palavras: o `wordsOf` do web. */
fun ollamaWords(query: String): String = query.split(SPACES).filter { it.isNotEmpty() }.joinToString(" ")

/** O texto já basta para uma busca: os resultados tomam o lugar da lista. */
fun searchesOllama(query: String): Boolean = ollamaWords(query).length >= MIN_OLLAMA_QUERY

private fun fixed(
    value: Double,
    digits: Int,
): String = BigDecimal(value).setScale(digits, RoundingMode.HALF_UP).toPlainString()

/** `1,2 mi`, `35 mil`, `800`. */
fun formatCount(count: Long): String {
    fun short(value: Double): String = fixed(value, if (value < SHORT_BELOW) 1 else 0).replace('.', ',').replaceFirst(",0", "")
    return when {
        count >= MILLION -> "${short(count / MILLION)} mi"
        count >= THOUSAND -> "${floor(count / THOUSAND + 0.5).toLong()} mil"
        else -> count.toString()
    }
}

/** "Versões 1b, 4b, 8b. 1,2 mi downloads"; nulo quando o Ollama não diz nem um nem outro. */
fun ollamaDetail(model: OllamaModel): String? {
    val parts =
        listOfNotNull(
            ComputerModelTexts.ollamaSizes(model.sizes.joinToString(", ")).takeIf { model.sizes.isNotEmpty() },
            model.downloads?.let { ComputerModelTexts.ollamaDownloads(formatCount(it)) },
        )
    return parts.joinToString(". ").takeIf { parts.isNotEmpty() }
}

/** Uma versão a baixar, com o que ela já é no computador escolhido. */
data class OllamaVersion(
    val id: String,
    val tag: String,
    /** O nome que os avisos dizem: "qwen3 8b". */
    val name: String,
    /** "5,2 GB no disco, 12 GB de RAM recomendados". */
    val needs: String,
    /** O modelo já está na lista do computador (pedido, baixando ou pronto): o que ela diz dele, no lugar do botão. */
    val known: String?,
    /** O nome acessível do botão de baixar. */
    val label: String,
)

private fun knownText(model: ComputerModel?): String? =
    model?.takeIf { it.pending != null || it.state != ModelState.Available }?.let { it.pending ?: it.status }

fun ollamaVersions(
    tags: OllamaTags,
    target: ComputerGroup?,
): List<OllamaVersion> =
    tags.tags.map { entry ->
        val size = formatGb(entry.bytes)
        val name = "${tags.name} ${entry.tag}"
        OllamaVersion(
            id = entry.id,
            tag = entry.tag,
            name = name,
            needs = ComputerModelTexts.needs(size, entry.ramGb),
            known = knownText(target?.models?.firstOrNull { it.id == entry.id }),
            label = ComputerModelTexts.downloadLabel(name, size, null),
        )
    }
