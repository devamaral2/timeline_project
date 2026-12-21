package app.braid.mobile.data.vault

import app.braid.mobile.core.network.ApiClientFactory
import app.braid.mobile.domain.vault.VaultRepository
import dagger.Binds
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton

@Module
@InstallIn(SingletonComponent::class)
abstract class VaultBindings {
    @Binds
    @Singleton
    abstract fun bindVaultRepository(repository: DefaultVaultRepository): VaultRepository
}

@Module
@InstallIn(SingletonComponent::class)
object VaultProvider {
    @Provides
    @Singleton
    fun provideVaultApi(clients: ApiClientFactory): VaultApi = clients.create(VaultApi::class.java)
}
