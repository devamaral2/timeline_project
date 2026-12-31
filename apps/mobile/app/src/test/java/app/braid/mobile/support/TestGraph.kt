package app.braid.mobile.support

import app.braid.mobile.core.network.ApiClientFactory
import app.braid.mobile.core.network.createAuthApi
import app.braid.mobile.data.agents.DefaultPersonAgentsRepository
import app.braid.mobile.data.agents.PersonAgentsApi
import app.braid.mobile.data.chat.DefaultChatRepository
import app.braid.mobile.data.externalwrite.DefaultExternalWriteRepository
import app.braid.mobile.data.externalwrite.ExternalWritesApi
import app.braid.mobile.data.machines.DefaultMachinesRepository
import app.braid.mobile.data.machines.MachinesApi
import app.braid.mobile.data.projects.DefaultProjectRepository
import app.braid.mobile.data.projects.ProjectsApi
import app.braid.mobile.data.providers.ProvidersApi
import app.braid.mobile.data.requests.RequestsApi
import app.braid.mobile.data.session.DefaultSessionRepository
import app.braid.mobile.data.session.SessionReadResult
import app.braid.mobile.data.session.SessionStorage
import app.braid.mobile.data.session.StoredSession
import app.braid.mobile.domain.agents.PersonAgentsStore
import app.braid.mobile.domain.chat.ModelSelector

/** Guarda a sessão na memória: o armazenamento cifrado é uma das trocas da fronteira de teste. */
class InMemorySessionStorage(
    var session: StoredSession? = null,
    var readResultOverride: SessionReadResult? = null,
) : SessionStorage {
    override suspend fun read(): StoredSession? = session

    override suspend fun readResult(): SessionReadResult =
        readResultOverride ?: session?.let(SessionReadResult::Present) ?: SessionReadResult.Absent

    override suspend fun write(session: StoredSession) {
        this.session = session
    }

    override suspend fun clear() {
        session = null
    }
}

/** A mesma ligação de produção, apontada para o [TestBackend]. */
class TestGraph(
    val backend: TestBackend,
    val storage: InMemorySessionStorage = InMemorySessionStorage(),
) {
    val sessionRepository = DefaultSessionRepository(storage, createAuthApi(backend.url))
    val apis = ApiClientFactory(backend.url, sessionRepository)

    fun personAgents() =
        PersonAgentsStore(
            DefaultPersonAgentsRepository(apis.create(PersonAgentsApi::class.java), apis.create(ProvidersApi::class.java)),
        )

    fun externalWrites() = DefaultExternalWriteRepository(apis.create(ExternalWritesApi::class.java))

    fun machines() = DefaultMachinesRepository(apis.create(MachinesApi::class.java))

    fun projects() = DefaultProjectRepository(apis.create(ProjectsApi::class.java))

    fun models() = ModelSelector(DefaultChatRepository(apis.create(RequestsApi::class.java)), InMemoryModelSelectionStore())
}
