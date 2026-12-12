package app.braid.mobile.ui.navigation

import app.braid.mobile.domain.execution.ExecutionRun
import app.braid.mobile.domain.execution.ExecutionTarget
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
 * O resumo de uma conversa do assistente (S31a, spec 346), aberto pelo "Ver conversa" do chat; o id é o da conversa, que não é de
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

/** A edição da tarefa agendada, aberta pelo detalhe dela; o ViewModel lê o [taskId] do argumento. */
@Serializable
data class ScheduledTaskEditRoute(
    val taskId: String,
)

/** A tela "Notificações" do chat, aberta pelo `/notificacoes`; voltar reabre o chat. */
@Serializable
data object NotificationsRoute

/**
 * Aonde a linha da gaveta de execução leva: a conversa abre o resumo dela pelo id da conversa ([ConversationRoute], que lê só
 * `GET /api/requests/{id}`); as demais execuções abrem o detalhe da tarefa.
 */
fun executionRunRoute(run: ExecutionRun): Any =
    when (run.target) {
        ExecutionTarget.Conversation -> ConversationRoute(run.id)
        ExecutionTarget.Task -> TaskDetailRoute(run.id)
    }

/**
 * Aonde a linha da lista de Tarefas leva: a conversa (tipo `chat`) abre o resumo dela pelo id ([ConversationRoute]); as demais
 * linhas, o detalhe da tarefa.
 */
fun taskCardRoute(card: TaskCard): Any = if (card.kind == TaskKind.Chat) ConversationRoute(card.id) else TaskDetailRoute(card.id)
