package app.braid.mobile.domain.task

/*
 * Os nomes dos status, como o web os escreve: `human-status-names.ts` e `agent-status-names.ts`. A ordem dos pares é a
 * dos Records do web: a faceta de status da gaveta de filtros ordena as fichas por ela (`TaskFacets.kt`).
 */

/** Os quatro nomes de status de pessoa (no glifo, na escolha de status e nas fichas de filtro); ADR 0047. */
val HUMAN_STATUS_NAMES: List<Pair<TaskStatus, String>> =
    listOf(
        TaskStatus.Todo to "Em aberto",
        TaskStatus.Reserved to "Reservada",
        TaskStatus.Done to "Feito",
        TaskStatus.Cancel to "Cancelada",
    )

/** O nome da agendada que espera a pessoa ativar (ADR 0081): o mesmo na lista, na tela e no cartão do chat. */
const val AWAITING_ACTIVATION_NAME = "Aguardando sua ativação"

/** Os nove nomes de status de agente (na lista e no detalhe). */
val AGENT_STATUS_NAMES: List<Pair<TaskStatus, String>> =
    listOf(
        TaskStatus.AwaitingActivation to AWAITING_ACTIVATION_NAME,
        TaskStatus.Preparing to "Preparando",
        TaskStatus.Queued to "Na fila",
        TaskStatus.Running to "Trabalhando",
        TaskStatus.Waiting to "Esperando",
        TaskStatus.Completed to "Concluído",
        TaskStatus.Interrupted to "Interrompido",
        TaskStatus.Failed to "Falhou",
        TaskStatus.Cancelled to "Cancelado",
    )

private val humanNames = HUMAN_STATUS_NAMES.toMap()
private val agentNames = AGENT_STATUS_NAMES.toMap()

/** O nome de um status de pessoa; `null` para o que não é de pessoa (inclusive o desconhecido). */
fun humanStatusName(status: TaskStatus?): String? = humanNames[status]

/** O nome curto de um status de agente ("Na fila"); `null` para o que não é de agente (inclusive o desconhecido). */
fun agentStatusName(status: TaskStatus?): String? = agentNames[status]

/** O nome da tarefa de pessoa sem status (a de referência): ela só marca um horário na agenda. */
const val REFERENCE_STATUS_NAME = "Sem status"
