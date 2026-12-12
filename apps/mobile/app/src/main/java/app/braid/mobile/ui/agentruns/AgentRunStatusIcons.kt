package app.braid.mobile.ui.agentruns

import app.braid.mobile.domain.agentrun.AgentRunStatus
import app.braid.mobile.domain.task.TaskStatus

/** O ícone quadrado de agente que desenha cada estado da execução. */
internal fun AgentRunStatus.taskStatus(): TaskStatus =
    when (this) {
        AgentRunStatus.Queued -> TaskStatus.Queued
        AgentRunStatus.Running -> TaskStatus.Running
        AgentRunStatus.Succeeded -> TaskStatus.Completed
        AgentRunStatus.Failed -> TaskStatus.Failed
        AgentRunStatus.Cancelled -> TaskStatus.Cancelled
    }
