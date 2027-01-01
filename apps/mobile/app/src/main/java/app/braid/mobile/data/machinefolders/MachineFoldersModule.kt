package app.braid.mobile.data.machinefolders

import app.braid.mobile.core.network.ApiClientFactory
import app.braid.mobile.domain.machinefolders.MachineFoldersRepository
import dagger.Binds
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton

@Module
@InstallIn(SingletonComponent::class)
abstract class MachineFoldersBindings {
    @Binds
    @Singleton
    abstract fun bindMachineFoldersRepository(repository: DefaultMachineFoldersRepository): MachineFoldersRepository
}

@Module
@InstallIn(SingletonComponent::class)
object MachineFoldersProvider {
    @Provides
    @Singleton
    fun provideMachineFoldersApi(clients: ApiClientFactory): MachineFoldersApi = createMachineFoldersApi(clients)
}
