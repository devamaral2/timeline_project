package app.braid.mobile.data.deploy

import retrofit2.http.GET
import retrofit2.http.Path
import retrofit2.http.Query

interface DeployRunApi {
    /** `GET /api/tasks/{taskId}/deploy`: o instantâneo da execução, sem o texto do log. Só o dono lê. */
    @GET("api/tasks/{taskId}/deploy")
    suspend fun run(
        @Path("taskId") taskId: String,
    ): DeployRunDto

    /** `GET /api/tasks/{taskId}/deploy/steps/{stepId}/log?offset=N`: os pedaços do log a partir do deslocamento [offset] em bytes. */
    @GET("api/tasks/{taskId}/deploy/steps/{stepId}/log")
    suspend fun log(
        @Path("taskId") taskId: String,
        @Path("stepId") stepId: String,
        @Query("offset") offset: Long,
    ): DeployLogReadDto
}
