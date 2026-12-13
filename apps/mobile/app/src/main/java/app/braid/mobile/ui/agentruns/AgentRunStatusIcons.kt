package app.braid.mobile.ui.agentruns

import app.braid.mobile.domain.agentrun.AgentRunStatus
import app.braid.mobile.domain.task.TaskStatus

/** O ícone quadrado de agente que desenha cada estado da execução. */
internal fun AgentRunStatus.taskStatus(): TaskStatus =
    when (this) {
        AgentRunStatus.Queued -> TaskStatus.Queued
        AgentRunStatus.Running -> TaskStatus.Running
        // As três bolinhas âmbar do web. O nome de TaskStatus.Waiting ("Esperando") nunca chega à tela: todo uso na execução e
        // na thread é decorativo e o texto ao lado é o `label` ("Aguardando resposta").
        AgentRunStatus.AwaitingUser -> TaskStatus.Waiting
        AgentRunStatus.Succeeded -> TaskStatus.Completed
        AgentRunStatus.Failed -> TaskStatus.Failed
        AgentRunStatus.Cancelled -> TaskStatus.Cancelled
    }
