package app.braid.mobile.data.deploy

import retrofit2.http.GET
import retrofit2.http.Path

interface DeployRunApi {
    /** `GET /api/tasks/{taskId}/deploy`: o instantâneo da execução, sem o texto do log. Só o dono lê. */
    @GET("api/tasks/{taskId}/deploy")
    suspend fun run(
        @Path("taskId") taskId: String,
    ): DeployRunDto
}
