package app.braid.mobile.support

import app.braid.mobile.core.network.ApiClientFactory
import app.braid.mobile.core.network.createAuthApi
import app.braid.mobile.data.agents.DefaultPersonAgentsRepository
import app.braid.mobile.data.agents.PersonAgentsApi
import app.braid.mobile.data.chat.DefaultChatRepository
import app.braid.mobile.data.externalrepositories.DefaultExternalRepositoriesRepository
import app.braid.mobile.data.externalrepositories.ExternalRepositoriesApi
import app.braid.mobile.data.externalwrite.DefaultExternalWriteRepository
import app.braid.mobile.data.externalwrite.ExternalWritesApi
import app.braid.mobile.data.machinefolders.DefaultMachineFoldersRepository
import app.braid.mobile.data.machinefolders.createMachineFoldersApi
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
import java.time.Duration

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

/** A mesma ligação de produção, apontada para o [TestBackend]. [readTimeout] é o prazo padrão da API (um teste o encurta). */
class TestGraph(
    val backend: TestBackend,
    val storage: InMemorySessionStorage = InMemorySessionStorage(),
    readTimeout: Duration = ApiClientFactory.DEFAULT_READ_TIMEOUT,
) {
    val sessionRepository = DefaultSessionRepository(storage, createAuthApi(backend.url))
    val apis = ApiClientFactory(backend.url, sessionRepository, readTimeout)

    fun personAgents() =
        PersonAgentsStore(
            DefaultPersonAgentsRepository(apis.create(PersonAgentsApi::class.java), apis.create(ProvidersApi::class.java)),
        )

    fun externalWrites() = DefaultExternalWriteRepository(apis.create(ExternalWritesApi::class.java))

    fun machines() = DefaultMachinesRepository(apis.create(MachinesApi::class.java))

    /** As pastas dos computadores, com o prazo de leitura que a produção dá a elas (a API espera o computador até 15 s). */
    fun machineFolders() = DefaultMachineFoldersRepository(createMachineFoldersApi(apis))

    fun projects() = DefaultProjectRepository(apis.create(ProjectsApi::class.java))

    fun externalRepositories() = DefaultExternalRepositoriesRepository(apis.create(ExternalRepositoriesApi::class.java))

    fun models() = ModelSelector(DefaultChatRepository(apis.create(RequestsApi::class.java)), InMemoryModelSelectionStore())
}
