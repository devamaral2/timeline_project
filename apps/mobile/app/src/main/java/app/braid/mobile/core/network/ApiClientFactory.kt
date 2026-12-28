package app.braid.mobile.core.network

import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import retrofit2.Retrofit
import retrofit2.converter.kotlinx.serialization.asConverterFactory
import java.time.Duration

private val JSON_MEDIA_TYPE = "application/json".toMediaType()

private fun String.withTrailingSlash(): String = if (endsWith('/')) this else "$this/"

private fun retrofit(
    baseUrl: String,
    client: OkHttpClient,
): Retrofit =
    Retrofit
        .Builder()
        .baseUrl(baseUrl.withTrailingSlash())
        .client(client)
        .addConverterFactory(BraidJson.asConverterFactory(JSON_MEDIA_TYPE))
        .build()

/** O Auth é falado sem bearer e sem renovação: é ele quem emite e renova os tokens. */
fun <T : Any> createAuthApi(
    authBaseUrl: String,
    service: Class<T>,
): T = retrofit(authBaseUrl, OkHttpClient()).create(service)

inline fun <reified T : Any> createAuthApi(authBaseUrl: String): T = createAuthApi(authBaseUrl, T::class.java)

/**
 * Os serviços Retrofit da API, todos com bearer, renovação num 401 e repetição única. O prazo de leitura é o do OkHttp (10 s);
 * uma chamada em que a API espera outro computador responder (até 15 s) pede um maior em [create].
 */
class ApiClientFactory(
    private val apiBaseUrl: String,
    tokens: TokenProvider,
    readTimeout: Duration = DEFAULT_READ_TIMEOUT,
) {
    private val client =
        OkHttpClient
            .Builder()
            .addInterceptor(BearerInterceptor(tokens))
            .authenticator(TokenAuthenticator(tokens))
            .readTimeout(readTimeout)
            .build()
    private val retrofit = retrofit(apiBaseUrl, client)

    fun <T : Any> create(service: Class<T>): T = retrofit.create(service)

    /** O mesmo cliente (bearer, renovação, conexões) com outro prazo de leitura: só o desta interface muda. */
    fun <T : Any> create(
        service: Class<T>,
        readTimeout: Duration,
    ): T = retrofit(apiBaseUrl, client.newBuilder().readTimeout(readTimeout).build()).create(service)

    companion object {
        /** O prazo padrão do OkHttp, dito aqui para valer e para os testes o conhecerem. */
        val DEFAULT_READ_TIMEOUT: Duration = Duration.ofSeconds(10)
    }
}
