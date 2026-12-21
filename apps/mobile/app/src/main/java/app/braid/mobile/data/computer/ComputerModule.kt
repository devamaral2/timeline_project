package app.braid.mobile.data.computer

import app.braid.mobile.BuildConfig
import app.braid.mobile.core.network.ApiClientFactory
import app.braid.mobile.core.network.TokenProvider
import app.braid.mobile.domain.computer.ComputerRepository
import app.braid.mobile.domain.computer.ComputerTiming
import app.braid.mobile.domain.computer.Connectivity
import dagger.Binds
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton

@Module
@InstallIn(SingletonComponent::class)
abstract class ComputerBindings {
    @Binds
    @Singleton
    abstract fun bindConnectivity(connectivity: AndroidConnectivity): Connectivity
}

@Module
@InstallIn(SingletonComponent::class)
object ComputerProvider {
    @Provides
    @Singleton
    fun provideComputerRepository(
        clients: ApiClientFactory,
        tokens: TokenProvider,
    ): ComputerRepository =
        DefaultComputerRepository(
            clients.create(ComputerApi::class.java),
            ApiClientFactory(BuildConfig.AUTH_BASE_URL, tokens).create(ComputerAuthApi::class.java),
            BuildConfig.AUTH_BASE_URL,
        )

    @Provides
    fun provideComputerTiming(): ComputerTiming = ComputerTiming()
}
