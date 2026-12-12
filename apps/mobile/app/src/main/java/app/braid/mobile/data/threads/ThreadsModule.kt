package app.braid.mobile.data.threads

import app.braid.mobile.core.network.ApiClientFactory
import app.braid.mobile.domain.thread.ThreadRepository
import dagger.Binds
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton

@Module
@InstallIn(SingletonComponent::class)
abstract class ThreadsBindings {
    @Binds
    @Singleton
    abstract fun bindThreadRepository(repository: DefaultThreadRepository): ThreadRepository
}

@Module
@InstallIn(SingletonComponent::class)
object ThreadsProvider {
    @Provides
    @Singleton
    fun provideThreadsApi(clients: ApiClientFactory): ThreadsApi = clients.create(ThreadsApi::class.java)
}
