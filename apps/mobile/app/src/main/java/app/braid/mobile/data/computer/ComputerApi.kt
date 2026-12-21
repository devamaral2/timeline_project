package app.braid.mobile.data.computer

import kotlinx.serialization.Serializable
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST

/** `GET /api/computer/screen`, da API, como o web. */
interface ComputerApi {
    @GET("api/computer/screen")
    suspend fun screen(): ScreenStateDto
}

/** As duas rotas que são do Auth: ligar o computador e o bilhete da tela. O cliente leva o bearer e renova a sessão num 401. */
interface ComputerAuthApi {
    @POST("api/computer/wake")
    suspend fun wake(
        @Body body: WakeRequestDto,
    ): PowerStateDto

    /** A resposta vem com o cookie que o bilhete exige no aperto de mão do WebSocket. */
    @POST("api/computer/screen-ticket")
    suspend fun ticket(): Response<ScreenTicketDto>
}

/** `computerScreenStateSchema`. */
@Serializable
data class ScreenStateDto(
    val state: String,
    val reason: String? = null,
)

/** `computerWakeRequestSchema`, estrito: sem `retry`, o corpo é `{}`. */
@Serializable
data class WakeRequestDto(
    val retry: Boolean? = null,
)

/** `computerPowerStateSchema`. */
@Serializable
data class PowerStateDto(
    val state: String,
    val awake: Int? = null,
    val max: Int? = null,
)

@Serializable
class ScreenTicketDto(
    val ticket: String,
)

/** `computerScreenControlSchema`. */
@Serializable
class ControlMessageDto(
    val type: String,
    val state: String,
    val reason: String? = null,
    val token: String? = null,
)
