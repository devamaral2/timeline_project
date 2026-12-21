package app.braid.mobile.data.accesskey

import app.braid.mobile.BuildConfig
import app.braid.mobile.core.network.ApiClientFactory
import app.braid.mobile.core.network.TokenProvider
import app.braid.mobile.domain.accesskey.AccessKeyRepository
import app.braid.mobile.domain.accesskey.McpAddress
import app.braid.mobile.domain.accesskey.mcpPublicUrl
import dagger.Binds
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton

@Module
@InstallIn(SingletonComponent::class)
abstract class AccessKeyBindings {
    @Binds
    @Singleton
    abstract fun bindAccessKeyRepository(repository: DefaultAccessKeyRepository): AccessKeyRepository
}

@Module
@InstallIn(SingletonComponent::class)
object AccessKeyProvider {
    /** As rotas de chaves moram no Auth, não na API: um cliente com o mesmo bearer e a mesma renovação, noutro endereço. */
    @Provides
    @Singleton
    fun provideAccessKeyApi(tokens: TokenProvider): AccessKeyApi =
        ApiClientFactory(BuildConfig.AUTH_BASE_URL, tokens).create(AccessKeyApi::class.java)

    @Provides
    fun provideMcpAddress(): McpAddress = McpAddress(mcpPublicUrl(BuildConfig.AUTH_BASE_URL, BuildConfig.MCP_PUBLIC_URL))
}
