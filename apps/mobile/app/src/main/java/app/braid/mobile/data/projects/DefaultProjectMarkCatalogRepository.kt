package app.braid.mobile.data.projects

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.preferences.safeData
import app.braid.mobile.domain.project.ProjectMarkCatalog
import app.braid.mobile.domain.project.ProjectMarkCatalogRepository
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.net.HttpURLConnection
import java.util.concurrent.ConcurrentHashMap
import javax.inject.Inject

private val CATALOG = stringPreferencesKey("project_mark_catalog")

/** O catálogo da marca: o da API, com a última cópia no DataStore (`braid_settings`). É o mesmo para todo usuário. */
class DefaultProjectMarkCatalogRepository
    @Inject
    constructor(
        private val api: ProjectsApi,
        private val store: DataStore<Preferences>,
    ) : ProjectMarkCatalogRepository {
        private val mutableCatalog = MutableStateFlow<ProjectMarkCatalog?>(null)
        override val catalog: StateFlow<ProjectMarkCatalog?> = mutableCatalog.asStateFlow()

        private val network = Mutex()

        /** O catálogo baixado que ainda não foi gravado: a gravação se repete a cada resposta do servidor. */
        private var unsaved: ProjectMarkCatalogDto? = null

        /** Os glifos desconhecidos à espera de uma busca, e os que o servidor já respondeu desde o último [refresh]. */
        private val wanted: MutableSet<String> = ConcurrentHashMap.newKeySet()
        private val searched: MutableSet<String> = ConcurrentHashMap.newKeySet()

        override suspend fun refresh() {
            network.withLock {
                searched.clear()
                restore()
                fetch()
            }
        }

        override suspend fun lookUp(glyph: String) {
            if (isSettled(glyph)) return
            wanted += glyph
            network.withLock {
                restore()
                // Fora de [wanted], uma busca feita enquanto este esperava já respondeu por ele, com ou sem sucesso.
                if (isSettled(glyph) || glyph !in wanted) return@withLock
                // Uma busca só responde por todos os que esperavam por ela.
                val covered = wanted.toSet()
                // A que falha não conta: a próxima marca a citar o glifo busca de novo.
                if (fetch()) searched += covered
                wanted -= covered
            }
        }

        private fun isSettled(glyph: String): Boolean = mutableCatalog.value?.glyph(glyph) != null || glyph in searched

        /** A cópia guardada, antes de falar com o servidor. A ilegível é como nenhuma: a busca a substitui. */
        private suspend fun restore() {
            if (mutableCatalog.value != null) return
            val stored = store.safeData().first()[CATALOG] ?: return
            mutableCatalog.value =
                runCatching { BraidJson.decodeFromString<ProjectMarkCatalogDto>(stored).toDomain() }.getOrNull()
        }

        /** Falso quando o servidor não respondeu: sem rede ou com uma recusa. */
        private suspend fun fetch(): Boolean {
            var answered = false
            try {
                val response = api.markCatalog(mutableCatalog.value?.let { "\"${it.version}\"" })
                val body = response.body()
                // Sem corpo: 304 (a cópia está em dia) ou uma recusa; nos dois casos vale o que há.
                answered = body != null || response.code() == HttpURLConnection.HTTP_NOT_MODIFIED
                if (body != null) {
                    mutableCatalog.value = body.toDomain()
                    unsaved = body
                }
                if (answered) persist()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                // Sem rede, ou sem onde gravar: a marca nunca derruba a tela.
            }
            return answered
        }

        private suspend fun persist() {
            val pending = unsaved ?: return
            store.edit { it[CATALOG] = BraidJson.encodeToString(ProjectMarkCatalogDto.serializer(), pending) }
            unsaved = null
        }
    }
