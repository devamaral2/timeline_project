package app.braid.mobile.data.deploy

import retrofit2.http.GET
import retrofit2.http.Path
import retrofit2.http.Query

interface DeployRunApi {
    /** `GET /api/agent-runs/{runId}/deploy`: o instantâneo da execução de deploy, sem o texto do log. Só o dono lê. */
    @GET("api/agent-runs/{runId}/deploy")
    suspend fun run(
        @Path("runId") runId: String,
    ): DeployRunDto

    /** `GET /api/agent-runs/{runId}/deploy/steps/{stepId}/log?offset=N`: os pedaços do log a partir do deslocamento [offset] em bytes. */
    @GET("api/agent-runs/{runId}/deploy/steps/{stepId}/log")
    suspend fun log(
        @Path("runId") runId: String,
        @Path("stepId") stepId: String,
        @Query("offset") offset: Long,
    ): DeployLogReadDto
}
