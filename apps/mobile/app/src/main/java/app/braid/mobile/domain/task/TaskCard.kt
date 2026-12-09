package app.braid.mobile.domain.task

import app.braid.mobile.domain.project.Project
import app.braid.mobile.domain.request.ModelSelection
import java.time.Instant

/** Quem executa a tarefa: a pessoa ou um agente. */
enum class TaskActor(
    /** O valor do filtro `actor` da API e do contrato. */
    val code: String,
) {
    Human("human"),
    Agent("agent"),
}

/** O tipo da tarefa; [code] é o nome que o contrato usa e que a linha escreve em mono. */
enum class TaskKind(
    val code: String,
) {
    Common("common"),
    Meal("meal"),
    Sleep("sleep"),
    Training("training"),
    Request("request"),

    /** A conversa do assistente: uma tarefa que cresce a cada turno (a lista a mostra como uma linha de agente). */
    Chat("chat"),
    SaveContent("save_content"),
    SaveContentWithTranscription("save_content_with_transcription"),
    SearchRequest("search_request"),
    BuildRequest("build_request"),
    InquiryRequest("inquiry_request"),
    ReviewRequest("review_request"),

    /** A tarefa agendada (ADR 0036): fora da agenda, sempre em Contínuas. */
    Cron("cron"),

    /** Uma execução da tarefa agendada, subtarefa dela: fora de todas as listas, sem situação. */
    CronRun("cron_run"),

    /** A execução do pipeline local de deploy, relatada por ele (ADR 0031): fora da agenda e sem situação. */
    Deploy("deploy"),
    Step("step"),
    ;

    /** Quem executa o tipo: os quatro de pessoa (`common`, `meal`, `sleep`, `training`) são humanos, todos os outros, de agente. */
    val actor: TaskActor get() = if (this in HUMAN_KINDS) TaskActor.Human else TaskActor.Agent

    companion object {
        private val HUMAN_KINDS = setOf(Common, Meal, Sleep, Training)

        fun fromCode(code: String): TaskKind = entries.firstOrNull { it.code == code } ?: error("Tipo de tarefa desconhecido: $code")
    }
}

/**
 * Os status das duas pontas; nenhum status de agente é igual a um de pessoa. [Unknown] é o valor
 * que a API mandou e este app não conhece: lê-se sem erro e se desenha neutro, sem nome próprio.
 */
enum class TaskStatus(
    val code: String,
) {
    Todo("todo"),
    ToDefine("toDefine"),
    Doing("doing"),
    InHold("inHold"),
    Done("done"),
    Cancel("cancel"),
    Missed("missed"),
    Queued("queued"),
    Running("running"),
    Waiting("waiting"),
    AwaitingTranscription("awaiting_transcription"),
    Failed("failed"),
    Preparing("preparing"),
    Starting("starting"),
    Completed("completed"),
    Interrupted("interrupted"),
    Cancelled("cancelled"),
    RolledBack("rolled_back"),
    Unknown("unknown"),
    ;

    companion object {
        /** Um código fora do enum (um status novo da API) vira [Unknown] em vez de derrubar a leitura. */
        fun fromCode(code: String): TaskStatus = entries.firstOrNull { it.code == code } ?: Unknown
    }
}

/** A prioridade da tarefa, da mais alta à mais baixa: a ordem do enum é a ordem do filtro e do parâmetro `priority`. */
enum class TaskPriority(
    val code: String,
    /** O rótulo da tela. */
    val label: String,
) {
    Urgent("urgent", "Urgente"),
    High("high", "Alta"),
    Medium("medium", "Média"),
    Low("low", "Baixa"),
    ;

    companion object {
        fun fromCode(code: String): TaskPriority = entries.firstOrNull { it.code == code } ?: error("Prioridade desconhecida: $code")
    }
}

enum class RecurrenceFrequency(
    val code: String,
) {
    Daily("daily"),
    Weekly("weekly"),
    Monthly("monthly"),
    Yearly("yearly"),
    ;

    companion object {
        fun fromCode(code: String): RecurrenceFrequency = entries.firstOrNull { it.code == code } ?: error("Frequência desconhecida: $code")
    }
}

/** A regra de uma série; [byWeekday] é a máscara de dias (bit 0 = domingo) e as datas são dias civis `YYYY-MM-DD`. */
data class RecurrenceRule(
    val frequency: RecurrenceFrequency,
    val interval: Int,
    val byWeekday: Int?,
    val byMonthDay: Int?,
    val byMonth: Int?,
    val timeOfDay: String,
    val startsOn: String,
    val endsOn: String? = null,
)

/** A ocorrência de uma série em que o cartão está; [detached] é a que já não segue a regra. */
data class TaskRecurrence(
    val id: String,
    val occurrenceOn: String,
    val detached: Boolean,
    val rule: RecurrenceRule,
)

/**
 * O cartão de tarefa do contrato, do jeito que as listas o leem. Tarefa de pessoa
 * sem [status] é a tarefa de referência ("Só agenda"). Passos, tarefas longas e
 * tarefas sem início não entram na agenda.
 */
data class TaskCard(
    val id: String,
    val actor: TaskActor,
    val kind: TaskKind,
    val status: TaskStatus?,
    val name: String,
    val startedAt: Instant?,
    val estimatedFinishAt: Instant?,
    val longRunning: Boolean,
    val tags: List<String>,
    val revision: Int,
    /** Os tipos dos artefatos ligados à tarefa; só a faceta "Com artefato" da gaveta de filtros olha se há algum. */
    val artifactTypes: List<String> = emptyList(),
    val priority: TaskPriority = TaskPriority.Medium,
    val recurrence: TaskRecurrence? = null,
    /** A tarefa principal, quando esta é subtarefa (ADR 0016); a lista só a usa se a principal também veio. */
    val parentTaskId: String? = null,
    /** Quantos minutos antes do início (ou do prazo, na tarefa longa) cada lembrete avisa. */
    val notifyOffsetsMinutes: List<Int> = emptyList(),
    /** O projeto da tarefa: a lista o mostra abaixo do título; o formulário da pessoa o troca. */
    val project: Project = Project.Personal,
    /** A situação da tarefa de agente que terminou; ausente em pessoa, passo, execução agendada e pedido aberto. */
    val situation: TaskSituation? = null,
    /** A escolha de provedor, modelo e esforço do pedido; só o cartão de agente a traz, e a linha só desenha o provedor com ela. */
    val model: ModelSelection? = null,
    /** Só na tarefa `chat` com o Hermes: a conversa roda pelo OpenRouter, e a linha e o detalhe desenham o robô ao lado da marca. */
    val hermes: Boolean = false,
    /** O perfil de agente que atende a tarefa (spec #321), como texto; a linha e a gaveta de execução escrevem o rótulo dele. */
    val agent: String? = null,
    /** Só na tarefa `chat` de rota `local` (ADR 0032): a conversa com o Claude Code da máquina de origem, que o app só lê. */
    val local: Boolean = false,
    /** Só na tarefa agendada (`cron`, ADR 0036): a regra que a linha escreve e que diz se ela roda uma vez só. */
    val schedule: Schedule? = null,
    /** Só na tarefa agendada que escolheu um perfil de agente (ADR 0038): o código do perfil (`entidades`, `email`…). */
    val agent: String? = null,
)
