package app.braid.mobile.domain.deploy

import java.time.Instant

/** Os sete estados de uma etapa do pipeline (`deployStepStateSchema`); [label] é a palavra que a tela escreve ao lado da cor. */
enum class DeployStepState(
    val code: String,
    val label: String,
) {
    Pending("pending", "na fila"),
    Running("running", "executando"),
    Passed("passed", "feito"),
    Failed("failed", "falhou"),
    Stopped("stopped", "interrompida"),
    Warning("warning", "aviso"),
    Skipped("skipped", "pulada"),
    ;

    companion object {
        fun fromCode(code: String): DeployStepState =
            entries.firstOrNull { it.code == code } ?: error("Estado de etapa de deploy desconhecido: $code")
    }
}

/** O estado de uma sessão, derivado das etapas dela por [deploySessionState]. */
enum class DeploySessionState(
    val code: String,
    val label: String,
) {
    Failed("failed", "falhou"),
    Running("running", "executando"),
    Stopped("stopped", "interrompida"),
    Passed("passed", "feito"),
    Pending("pending", "na fila"),
    ;

    companion object {
        fun fromCode(code: String): DeploySessionState =
            entries.firstOrNull { it.code == code } ?: error("Estado de sessão de deploy desconhecido: $code")
    }
}

/** O status da execução (`deployRunStatusSchema`); [label] é a palavra do agente no cabeçalho: "Executando" no lugar de "Trabalhando". */
enum class DeployRunStatus(
    val code: String,
    val label: String,
) {
    Running("running", "Executando"),
    Completed("completed", "Concluído"),
    Failed("failed", "Falhou"),
    Interrupted("interrupted", "Interrompido"),
    ;

    companion object {
        fun fromCode(code: String): DeployRunStatus =
            entries.firstOrNull { it.code == code } ?: error("Status de deploy desconhecido: $code")
    }
}

enum class DeployTrigger(
    val code: String,
) {
    Timer("timer"),
    Manual("manual"),
    ;

    companion object {
        fun fromCode(code: String): DeployTrigger =
            entries.firstOrNull { it.code == code } ?: error("Disparo de deploy desconhecido: $code")
    }
}

/** Uma etapa do pipeline. [remark] é a observação que o pipeline deu (a razão de uma pulada, o aviso de uma leve). */
data class DeployStep(
    val id: String,
    val name: String,
    val state: DeployStepState,
    val light: Boolean,
    val startedAt: Instant?,
    val finishedAt: Instant?,
    val remark: String?,
    val logBytes: Long,
)

/** Uma sessão do deploy: o grupo de etapas que o pipeline roda junto. Não é a sessão de pedidos do chat. */
data class DeploySession(
    val id: String,
    val title: String,
    val steps: List<DeployStep>,
)

/** O instantâneo que o pipeline relatou (`DeployRunSnapshot`): o que o detalhe da tarefa de deploy desenha. */
data class DeployRun(
    val commit: String,
    val message: String,
    val trigger: DeployTrigger,
    val startedAt: Instant,
    val finishedAt: Instant?,
    val status: DeployRunStatus,
    val conclusion: String?,
    val sessions: List<DeploySession>,
)

/** A execução de deploy não existe, é de outro usuário (403) ou a tarefa não é de deploy (404). */
class DeployRunNotFoundException(
    cause: Throwable? = null,
) : Exception("Execução de deploy não encontrada.", cause)

interface DeployRunRepository {
    /** O instantâneo da execução da tarefa [taskId]. Não existe ou é de outro usuário sobe como [DeployRunNotFoundException]. */
    suspend fun run(taskId: String): DeployRun

    /**
     * O log da etapa [stepId] a partir do deslocamento [offset] (bytes): só o texto que passou dele. Não existe ou é de
     * outro usuário sobe como [DeployRunNotFoundException].
     */
    suspend fun log(
        taskId: String,
        stepId: String,
        offset: Long,
    ): DeployLogRead
}
