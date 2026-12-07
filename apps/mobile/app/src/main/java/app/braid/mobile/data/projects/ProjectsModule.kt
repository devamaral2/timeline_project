package app.braid.mobile.data.projects

import app.braid.mobile.core.network.ApiClientFactory
import app.braid.mobile.domain.project.ProjectMarkCatalogRepository
import app.braid.mobile.domain.project.ProjectRepository
import dagger.Binds
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton

@Module
@InstallIn(SingletonComponent::class)
abstract class ProjectsBindings {
    @Binds
    @Singleton
    abstract fun bindProjectRepository(repository: DefaultProjectRepository): ProjectRepository

    /** Um só no app: o catálogo à mão e os pedidos já feitos valem para todas as telas. */
    @Binds
    @Singleton
    abstract fun bindProjectMarkCatalogRepository(repository: DefaultProjectMarkCatalogRepository): ProjectMarkCatalogRepository
}

@Module
@InstallIn(SingletonComponent::class)
object ProjectsProvider {
    @Provides
    @Singleton
    fun provideProjectsApi(clients: ApiClientFactory): ProjectsApi = clients.create(ProjectsApi::class.java)
}
