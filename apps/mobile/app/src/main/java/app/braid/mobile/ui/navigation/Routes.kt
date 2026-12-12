package app.braid.mobile.ui.navigation

import app.braid.mobile.domain.execution.ExecutionRun
import app.braid.mobile.domain.task.TaskCard
import app.braid.mobile.domain.task.TaskKind
import kotlinx.serialization.Serializable

/** Rotas tipadas do Navigation Compose; cada ticket de tela acrescenta as suas aqui. */
@Serializable
data object LoginRoute

/** A Agenda é a primeira tela depois de entrar e a base da pilha: o voltar do sistema nela sai do app. */
@Serializable
data object AgendaRoute

@Serializable
data object TasksRoute

@Serializable
data object DocumentsRoute

/** O detalhe de um artefato, aberto pela lista; o ViewModel lê o [documentId] do argumento. */
@Serializable
data class DocumentDetailRoute(
    val documentId: String,
)

/** O formulário de um artefato novo, aberto pelo `/nota` do chat; [name] é o que foi digitado depois do comando. */
@Serializable
data class NewDocumentRoute(
    val name: String? = null,
)

/** A edição da nota de texto própria, aberta pelo detalhe do artefato. */
@Serializable
data class EditDocumentRoute(
    val documentId: String,
)

/**
 * Os detalhes de um projeto, abertos só pela linha "Projeto" dos detalhes de uma tarefa ou de um artefato; o ViewModel
 * lê o [projectId] do argumento. O voltar da pilha leva ao detalhe de origem.
 */
@Serializable
data class ProjectDetailRoute(
    val projectId: String,
)

/** O detalhe de uma tarefa, aberto pela Agenda e pelas ligações do próprio detalhe; o ViewModel lê o [taskId] do argumento. */
@Serializable
data class TaskDetailRoute(
    val taskId: String,
)

/**
 * O resumo de uma conversa do assistente (S31a, spec 346), aberto pelo cartão da conversa na lista de Tarefas e pela thread de chat; o id é o da conversa, que não é de
 * nenhuma tarefa. O ViewModel lê o [conversationId] do argumento.
 */
@Serializable
data class ConversationRoute(
    val conversationId: String,
)

/**
 * O formulário de tarefa: criar (sem [taskId]) ou editar. [name] é o título já digitado no `/tarefa comprar pão` do
 * chat; o ViewModel lê os dois do argumento.
 */
@Serializable
data class TaskEditRoute(
    val taskId: String? = null,
    val name: String? = null,
)

/**
 * A lista de Execuções, que são threads (ADR 0045): aberta pelo link do topo do chat, no lugar do antigo "Ver conversa", e pelo
 * atalho "Execuções" da lista de Tarefas.
 */
@Serializable
data object ThreadsRoute

/** Uma thread aberta pela lista; o ViewModel lê o [threadId] do argumento. */
@Serializable
data class ThreadRoute(
    val threadId: String,
)

/**
 * Uma execução de agente: o deploy, a agendada, o turno de conversa... O ViewModel lê o [runId] do argumento, e o corpo próprio
 * do tipo (`kind`) é escolhido pela tela.
 */
@Serializable
data class AgentRunRoute(
    val runId: String,
)

/** A lista das tarefas agendadas, aberta pelo atalho "Tarefas agendadas" da lista de Tarefas e da de Execuções. */
@Serializable
data object ScheduledTasksRoute

/** O formulário de uma tarefa agendada nova; criar abre o detalhe dela. */
@Serializable
data object ScheduledTaskNewRoute

/** O detalhe de uma tarefa agendada; o ViewModel lê o [scheduleId] do argumento. */
@Serializable
data class ScheduledTaskRoute(
    val scheduleId: String,
)

/** A edição da tarefa agendada, aberta pelo detalhe dela; o ViewModel lê o [taskId] do argumento. */
@Serializable
data class ScheduledTaskEditRoute(
    val taskId: String,
)

/** A tela "Notificações" do chat, aberta pelo `/notificacoes`; voltar reabre o chat. */
@Serializable
data object NotificationsRoute

/**
 * Aonde a linha da gaveta de execução leva: toda linha é uma conversa, e abre o resumo dela pelo id ([ConversationRoute], que lê
 * só `GET /api/requests/{id}`).
 */
fun executionRunRoute(run: ExecutionRun): Any = ConversationRoute(run.id)

/**
 * Aonde a linha da lista de Tarefas leva: a conversa (tipo `chat`) abre o resumo dela pelo id ([ConversationRoute]); as demais
 * linhas, o detalhe da tarefa.
 */
fun taskCardRoute(card: TaskCard): Any = if (card.kind == TaskKind.Chat) ConversationRoute(card.id) else TaskDetailRoute(card.id)
