package app.braid.mobile.data.tasks

import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path

interface ScheduledTasksApi {
    /** `GET /api/requests/scheduled`: as tarefas agendadas do usuário. */
    @GET("api/requests/scheduled")
    suspend fun list(): List<ScheduledTaskDto>

    /** O agendamento e as 50 execuções mais recentes; 404 quando a tarefa não é uma agendada do usuário. */
    @GET("api/requests/scheduled/{taskId}")
    suspend fun scheduled(
        @Path("taskId") taskId: String,
    ): ScheduledTaskDto

    /** "Ativar" (ADR 0081), sem corpo; responde 204. */
    @POST("api/requests/scheduled/{taskId}/activation")
    suspend fun activate(
        @Path("taskId") taskId: String,
    )

    /** "Executar agora", sem corpo. Responde 202 `{ runId }`; 409 com uma execução já aberta. */
    @POST("api/requests/scheduled/{taskId}/runs")
    suspend fun runNow(
        @Path("taskId") taskId: String,
        @Header("Idempotency-Key") idempotencyKey: String,
    ): RunStartedDto

    /** 201 `{ taskId }`; 409 no teto de tarefas ativas (`code`) ou com a mesma chave ainda em andamento. */
    @POST("api/requests/scheduled")
    suspend fun create(
        @Header("Idempotency-Key") idempotencyKey: String,
        @Body body: ScheduledTaskInputDto,
    ): ScheduledTaskCreatedDto

    /** Substitui nome, instrução, projeto e agendamento; responde 204. */
    @PUT("api/requests/scheduled/{taskId}")
    suspend fun update(
        @Path("taskId") taskId: String,
        @Body body: ScheduledTaskInputDto,
    )

    /** Substitui só o agendamento, no mesmo caminho; responde 204. */
    @PUT("api/requests/scheduled/{taskId}")
    suspend fun updateSchedule(
        @Path("taskId") taskId: String,
        @Body body: ScheduleChangeDto,
    )

    /** Cancela a rotina: ela deixa de disparar e a thread vai para Finalizadas, com as execuções; responde 204. */
    @DELETE("api/requests/scheduled/{taskId}")
    suspend fun delete(
        @Path("taskId") taskId: String,
    )
}
