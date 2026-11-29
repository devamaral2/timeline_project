package app.braid.mobile.domain.task

/*
 * Os nomes dos status, como o web os escreve: `human-status-names.ts` e `agent-status-names.ts`. A ordem dos pares é a
 * dos Records do web: a faceta de status da gaveta de filtros ordena as fichas por ela (`TaskFacets.kt`).
 */

/** Os sete nomes de status de pessoa (no glifo, na escolha de status e nas fichas de filtro). */
val HUMAN_STATUS_NAMES: List<Pair<TaskStatus, String>> =
    listOf(
        TaskStatus.Todo to "A fazer",
        TaskStatus.ToDefine to "Sem data",
        TaskStatus.Doing to "Em curso",
        TaskStatus.InHold to "Em espera",
        TaskStatus.Done to "Feito",
        TaskStatus.Cancel to "Cancelado",
        TaskStatus.Missed to "Não realizado",
    )

/** Os onze nomes de status de agente (na lista e no detalhe). */
val AGENT_STATUS_NAMES: List<Pair<TaskStatus, String>> =
    listOf(
        TaskStatus.Preparing to "Preparando",
        TaskStatus.Queued to "Na fila",
        TaskStatus.Starting to "Iniciando",
        TaskStatus.Running to "Trabalhando",
        TaskStatus.Waiting to "Esperando",
        TaskStatus.AwaitingTranscription to "Esperando transcrição",
        TaskStatus.Completed to "Concluído",
        TaskStatus.Interrupted to "Interrompido",
        TaskStatus.Failed to "Falhou",
        TaskStatus.Cancelled to "Cancelado",
        TaskStatus.RolledBack to "Revertido",
    )

private val humanNames = HUMAN_STATUS_NAMES.toMap()
private val agentNames = AGENT_STATUS_NAMES.toMap()

/** O nome de um status de pessoa; `null` para o que não é de pessoa (inclusive o desconhecido). */
fun humanStatusName(status: TaskStatus?): String? = humanNames[status]

/** O nome curto de um status de agente ("Na fila"); `null` para o que não é de agente (inclusive o desconhecido). */
fun agentStatusName(status: TaskStatus?): String? = agentNames[status]

/** O nome da tarefa de pessoa sem status: ela só marca um horário na agenda. */
const val REFERENCE_STATUS_NAME = "Só agenda"
