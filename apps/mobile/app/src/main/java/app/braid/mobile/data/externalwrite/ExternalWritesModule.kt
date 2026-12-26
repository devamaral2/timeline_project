package app.braid.mobile.data.externalwrite

import app.braid.mobile.core.network.ApiClientFactory
import app.braid.mobile.domain.externalwrite.ExternalWriteRepository
import dagger.Binds
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton

@Module
@InstallIn(SingletonComponent::class)
abstract class ExternalWritesBindings {
    @Binds
    @Singleton
    abstract fun bindExternalWriteRepository(repository: DefaultExternalWriteRepository): ExternalWriteRepository
}

@Module
@InstallIn(SingletonComponent::class)
object ExternalWritesProvider {
    @Provides
    @Singleton
    fun provideExternalWritesApi(clients: ApiClientFactory): ExternalWritesApi = clients.create(ExternalWritesApi::class.java)
}
