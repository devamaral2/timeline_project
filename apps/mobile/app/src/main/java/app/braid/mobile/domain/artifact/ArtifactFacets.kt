package app.braid.mobile.domain.artifact

import app.braid.mobile.domain.filters.FacetDef
import app.braid.mobile.domain.timeline.dayKeyOf
import app.braid.mobile.domain.timeline.isSameMonth
import app.braid.mobile.domain.timeline.weekOf
import java.time.Instant

/*
 * Port de `apps/web/src/lib/artifacts/artifact-facets.ts`: as facetas dos artefatos, para a gaveta de filtros da aba
 * Artefatos (`domain/filters/Facets.kt`): tipo, tag, quando foi atualizado e se pertence a uma tarefa. Funções puras,
 * conferidas contra as fixtures geradas pelas funções TS (`FacetsFixturesTest`). De quem é o artefato (Você, Agentes) não
 * está aqui: é o modo de visualização, que o shell guarda.
 */

/** Hoje, nesta semana (de domingo a sábado) e neste mês: o artefato de hoje tem os três. */
fun artifactUpdatedValues(
    artifact: Artifact,
    now: Instant,
): List<String> {
    val todayKey = dayKeyOf(now)
    val dayKey = dayKeyOf(artifact.updatedAt)
    val values = mutableListOf<String>()
    if (dayKey == todayKey) values += "today"
    if (dayKey in weekOf(todayKey)) values += "week"
    if (isSameMonth(dayKey, todayKey)) values += "month"
    return values
}

private val UPDATED_NAMES: List<Pair<String, String>> = listOf("today" to "Hoje", "week" to "Esta semana", "month" to "Este mês")
private val OTHER_NAMES: List<Pair<String, String>> = listOf("task" to "Com tarefa", "loose" to "Sem tarefa")

fun artifactFacetDefs(now: Instant): List<FacetDef<Artifact>> {
    val knownTypes = ArtifactType.known.associateBy { it.code }
    val updatedNames = UPDATED_NAMES.toMap()
    val otherNames = OTHER_NAMES.toMap()
    return listOf(
        FacetDef(
            id = "type",
            label = "Tipo",
            valuesOf = { listOf(it.typeCode) },
            // O tipo que este app ainda não conhece aparece com o código do contrato.
            labelOf = { value -> knownTypes[value]?.let(::artifactTypeLabel) ?: value },
            order = ArtifactType.known.map { it.code },
        ),
        FacetDef(id = "tag", label = "Tag", valuesOf = { it.tags }, labelOf = { "#$it" }),
        FacetDef(
            id = "updated",
            label = "Atualizado",
            valuesOf = { artifactUpdatedValues(it, now) },
            labelOf = { updatedNames[it] ?: it },
            order = UPDATED_NAMES.map { it.first },
        ),
        FacetDef(
            id = "other",
            label = "Outros",
            valuesOf = { listOf(if (it.tasks.isNotEmpty()) "task" else "loose") },
            labelOf = { otherNames[it] ?: it },
            order = OTHER_NAMES.map { it.first },
        ),
    )
}
