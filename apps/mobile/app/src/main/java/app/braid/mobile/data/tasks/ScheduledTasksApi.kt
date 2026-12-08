package app.braid.mobile.data.tasks

import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.POST
import retrofit2.http.Path

interface ScheduledTasksApi {
    /** O agendamento e as 50 execuções mais recentes; 404 quando a tarefa não é uma agendada do usuário. */
    @GET("api/requests/scheduled/{taskId}")
    suspend fun scheduled(
        @Path("taskId") taskId: String,
    ): ScheduledTaskDto

    /** "Executar agora", sem corpo. Responde 202 `{ runId }`; 409 com uma execução já aberta. */
    @POST("api/requests/scheduled/{taskId}/runs")
    suspend fun runNow(
        @Path("taskId") taskId: String,
        @Header("Idempotency-Key") idempotencyKey: String,
    ): RunStartedDto
}
