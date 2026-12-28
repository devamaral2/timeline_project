package app.braid.mobile.data.connections

import app.braid.mobile.core.network.ApiClientFactory
import app.braid.mobile.domain.connections.ConnectionsRepository
import app.braid.mobile.domain.connections.CustomProvidersRepository
import dagger.Binds
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton

@Module
@InstallIn(SingletonComponent::class)
abstract class ConnectionsBindings {
    @Binds
    @Singleton
    abstract fun bindConnectionsRepository(repository: DefaultConnectionsRepository): ConnectionsRepository

    @Binds
    @Singleton
    abstract fun bindCustomProvidersRepository(repository: DefaultCustomProvidersRepository): CustomProvidersRepository
}

@Module
@InstallIn(SingletonComponent::class)
object ConnectionsProvider {
    @Provides
    @Singleton
    fun provideConnectionsApi(clients: ApiClientFactory): ConnectionsApi = clients.create(ConnectionsApi::class.java)

    @Provides
    @Singleton
    fun provideCustomProvidersApi(clients: ApiClientFactory): CustomProvidersApi = clients.create(CustomProvidersApi::class.java)
}
