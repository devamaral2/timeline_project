package app.braid.mobile.data.deploy

import app.braid.mobile.core.network.ApiClientFactory
import app.braid.mobile.domain.deploy.DeployRunRepository
import dagger.Binds
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton

@Module
@InstallIn(SingletonComponent::class)
abstract class DeployRunBindings {
    @Binds
    @Singleton
    abstract fun bindDeployRunRepository(repository: DefaultDeployRunRepository): DeployRunRepository
}

@Module
@InstallIn(SingletonComponent::class)
object DeployRunProvider {
    @Provides
    @Singleton
    fun provideDeployRunApi(clients: ApiClientFactory): DeployRunApi = clients.create(DeployRunApi::class.java)
}
