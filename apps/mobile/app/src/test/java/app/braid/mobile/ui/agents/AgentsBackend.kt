package app.braid.mobile.ui.agents

import app.braid.mobile.data.providers.DefaultProvidersRepository
import app.braid.mobile.data.providers.ProvidersApi
import app.braid.mobile.data.session.StoredSession
import app.braid.mobile.support.TestBackend
import app.braid.mobile.support.TestBackend.Companion.fixture
import app.braid.mobile.support.TestGraph
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse

internal const val AGENTS_PATH = "/api/ai/agents"
internal const val ROUTER_PATH = "/api/ai/router-model"
internal const val OPTIONS_PATH = "/api/requests/model/options"
internal const val PROVIDERS_PATH = "/api/ai/providers"
internal const val DEFAULT_MODEL_PATH = "/api/ai/default-model"
internal const val FREE_USAGE_PATH = "/api/ai/free-usage"
internal const val SKILLS_PATH = "/api/ai/skills"
internal const val AVAILABLE_SKILLS_PATH = "/api/ai/skills/available"
internal const val CREATED_SKILLS_PATH = "/api/ai/skills/created"
internal const val DIARY_PATH = "/api/ai/skills/sk-diario"
internal const val SKILL_FILES_PATH = "/api/ai/skills/skill.grilling/files"
internal const val ROLE_FILES_PATH = "/api/ai/roles/organizador/files"

internal fun agentPath(id: String) = "$AGENTS_PATH/$id"

/** O servidor das telas dos agentes: a lista, as opções do seletor e a pessoa já dentro. */
internal class AgentsBackend : AutoCloseable {
    val backend = TestBackend()
    val graph = TestGraph(backend)
    val store = graph.personAgents()
    val models = graph.models()
    val providers = DefaultProvidersRepository(graph.apis.create(ProvidersApi::class.java))

    init {
        graph.storage.session = StoredSession("access", "refresh", "user-1", "ana@example.com", "Ana")
        runBlocking { graph.sessionRepository.restore() }
        backend.route("GET", AGENTS_PATH, fixture("person-agents"))
        backend.route("GET", OPTIONS_PATH, fixture("model-picker-options"))
        backend.route("GET", PROVIDERS_PATH, fixture("providers-mixed"))
        backend.route("GET", DEFAULT_MODEL_PATH, fixture("default-model-unset"))
        backend.route("GET", FREE_USAGE_PATH, fixture("free-usage-some"))
        backend.route("POST", AGENTS_PATH, fixture("person-agent-saved", 201))
        backend.route("PATCH", agentPath("ag-reviewer"), fixture("person-agent-edited"))
        backend.route("GET", AVAILABLE_SKILLS_PATH, fixture("skills-available"))
        backend.route("POST", SKILLS_PATH, fixture("skill-installed", 201))
        backend.route("GET", SKILL_FILES_PATH, fixture("skill-files"))
        backend.route("GET", ROLE_FILES_PATH, fixture("role-files"))
        backend.route("POST", CREATED_SKILLS_PATH, fixture("skill-created", 201))
        backend.route("GET", "$DIARY_PATH/files", fixture("skill-created-files"))
        backend.route("PUT", DIARY_PATH, fixture("skill-edited"))
        backend.route("DELETE", DIARY_PATH, MockResponse().setResponseCode(204))
        backend.route("DELETE", "$SKILLS_PATH/sk-receitas", MockResponse().setResponseCode(204))
        backend.route("DELETE", agentPath("ag-reviewer"), MockResponse().setResponseCode(204))
    }

    fun bodies(
        method: String,
        path: String,
    ) = backend.requestsTo(method, path).map { it.body.clone().readUtf8() }

    /** Tudo o que mudou alguma coisa no servidor. */
    fun writes() = backend.requests.filter { it.method != "GET" }.map { "${it.method} ${it.requestUrl?.encodedPath}" }

    override fun close() {
        store.forget()
        backend.close()
    }
}
