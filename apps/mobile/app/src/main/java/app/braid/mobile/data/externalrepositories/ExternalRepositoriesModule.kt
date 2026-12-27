package app.braid.mobile.data.externalrepositories

import app.braid.mobile.core.network.ApiClientFactory
import app.braid.mobile.domain.externalrepositories.ExternalRepositoriesRepository
import dagger.Binds
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton

@Module
@InstallIn(SingletonComponent::class)
abstract class ExternalRepositoriesBindings {
    @Binds
    @Singleton
    abstract fun bindExternalRepositoriesRepository(repository: DefaultExternalRepositoriesRepository): ExternalRepositoriesRepository
}

@Module
@InstallIn(SingletonComponent::class)
object ExternalRepositoriesProvider {
    @Provides
    @Singleton
    fun provideExternalRepositoriesApi(clients: ApiClientFactory): ExternalRepositoriesApi =
        clients.create(ExternalRepositoriesApi::class.java)
}
