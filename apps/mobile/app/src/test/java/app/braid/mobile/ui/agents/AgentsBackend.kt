package app.braid.mobile.ui.agents

import app.braid.mobile.data.session.StoredSession
import app.braid.mobile.support.TestBackend
import app.braid.mobile.support.TestBackend.Companion.fixture
import app.braid.mobile.support.TestGraph
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse

internal const val AGENTS_PATH = "/api/ai/agents"
internal const val ROUTER_PATH = "/api/ai/router-model"
internal const val OPTIONS_PATH = "/api/requests/model/options"

internal fun agentPath(id: String) = "$AGENTS_PATH/$id"

/** O servidor das telas dos agentes: a lista, as opções do seletor e a pessoa já dentro. */
internal class AgentsBackend : AutoCloseable {
    val backend = TestBackend()
    val graph = TestGraph(backend)
    val store = graph.personAgents()
    val models = graph.models()

    init {
        graph.storage.session = StoredSession("access", "refresh", "user-1", "ana@example.com", "Ana")
        runBlocking { graph.sessionRepository.restore() }
        backend.route("GET", AGENTS_PATH, fixture("person-agents"))
        backend.route("GET", OPTIONS_PATH, fixture("model-picker-options"))
        backend.route("POST", AGENTS_PATH, fixture("person-agent-saved", 201))
        backend.route("PATCH", agentPath("ag-reviewer"), fixture("person-agent-edited"))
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
