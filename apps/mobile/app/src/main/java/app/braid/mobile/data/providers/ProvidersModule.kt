package app.braid.mobile.data.providers

import app.braid.mobile.core.network.ApiClientFactory
import app.braid.mobile.domain.providers.ProvidersRepository
import dagger.Binds
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton

@Module
@InstallIn(SingletonComponent::class)
abstract class ProvidersBindings {
    @Binds
    @Singleton
    abstract fun bindProvidersRepository(repository: DefaultProvidersRepository): ProvidersRepository
}

@Module
@InstallIn(SingletonComponent::class)
object ProvidersProvider {
    @Provides
    @Singleton
    fun provideProvidersApi(clients: ApiClientFactory): ProvidersApi = clients.create(ProvidersApi::class.java)
}
