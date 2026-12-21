package app.braid.mobile.data.agentruns

import app.braid.mobile.core.network.ApiClientFactory
import app.braid.mobile.domain.agentrun.AgentRunRepository
import app.braid.mobile.domain.agentrun.RunLog
import app.braid.mobile.domain.agentrun.readConversation
import dagger.Binds
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton

@Module
@InstallIn(SingletonComponent::class)
abstract class AgentRunsBindings {
    @Binds
    @Singleton
    abstract fun bindAgentRunRepository(repository: DefaultAgentRunRepository): AgentRunRepository
}

@Module
@InstallIn(SingletonComponent::class)
object AgentRunsProvider {
    @Provides
    @Singleton
    fun provideAgentRunsApi(clients: ApiClientFactory): AgentRunsApi = clients.create(AgentRunsApi::class.java)

    @Provides
    fun provideRunLog(runs: AgentRunRepository): RunLog = RunLog { runId, from -> runs.readConversation(runId, from) }
}
