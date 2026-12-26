package app.braid.mobile.data.machines

import app.braid.mobile.core.network.ApiClientFactory
import app.braid.mobile.domain.machines.MachinesRepository
import dagger.Binds
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton

@Module
@InstallIn(SingletonComponent::class)
abstract class MachinesBindings {
    @Binds
    @Singleton
    abstract fun bindMachinesRepository(repository: DefaultMachinesRepository): MachinesRepository
}

@Module
@InstallIn(SingletonComponent::class)
object MachinesProvider {
    @Provides
    @Singleton
    fun provideMachinesApi(clients: ApiClientFactory): MachinesApi = clients.create(MachinesApi::class.java)
}
