package app.braid.mobile.ui.navigation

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
 * Os detalhes de um projeto, abertos pela linha "Projeto" dos detalhes de uma tarefa ou de um artefato, ou por uma linha da tela
 * "Projetos"; o ViewModel lê o [projectId] do argumento. O voltar da pilha leva à tela de origem.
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
 * O formulário de tarefa: criar (sem [taskId]) ou editar. [name] é o título já digitado no `/tarefa comprar pão` do
 * chat; o ViewModel lê os dois do argumento.
 */
@Serializable
data class TaskEditRoute(
    val taskId: String? = null,
    val name: String? = null,
)

/**
 * A lista de Execuções, que são threads (ADR 0045): aberta pelo link do topo do chat, no lugar do antigo "Ver conversa", pelo
 * comando `/resume` dele e pelo atalho "Execuções" da lista de Tarefas.
 */
@Serializable
data object ThreadsRoute

/** Uma thread aberta pela lista; o ViewModel lê o [threadId] do argumento. */
@Serializable
data class ThreadRoute(
    val threadId: String,
)

/**
 * A conversa de leitura de uma thread que não é chat (spec 364, D2): a Conversa de cada execução em sequência, sem campo de
 * resposta. [runId] é a âncora: a execução que a tela rola para o topo e destaca (no web, `#exec-<runId>`). A thread de chat não
 * abre aqui: vai ao chat.
 */
@Serializable
data class ThreadConversationRoute(
    val threadId: String,
    val runId: String? = null,
    /** "Responder": na thread de chat, o chat abre no turno da execução com o foco no campo de mensagem (no web, `?responder=1`). */
    val reply: Boolean = false,
)

/**
 * Uma execução de agente: o deploy, a agendada, o turno de conversa... O ViewModel lê o [runId] do argumento, e o corpo próprio
 * do tipo (`kind`) é escolhido pela tela.
 */
@Serializable
data class AgentRunRoute(
    val runId: String,
)

/** O formulário de uma tarefa agendada nova, aberto pelo menu da lista de threads; criar abre a thread dela. */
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

/** A tela "Conexões" (contas do Composio), aberta pela linha "Conexões" das Configurações; voltar reabre as Configurações no chat, o Vault de onde se veio ou, pelo `/connections` ([fromChat]), o chat. */
@Serializable
data class ConnectionsRoute(
    val fromScreen: Boolean = false,
    val fromChat: Boolean = false,
)

/** O detalhe de um serviço do Composio, aberto ao tocar numa conta ou num serviço de Conexões. */
@Serializable
data class ConnectionDetailRoute(
    val slug: String,
)

/** A tela "Vault" (as chaves salvas, só de consulta), aberta pela linha "Vault" das Configurações; voltar reabre as Configurações no chat ou, pelo `/vault` ([fromChat]), o chat. */
@Serializable
data class VaultRoute(
    val fromChat: Boolean = false,
)

/**
 * A tela "Projetos" (os projetos, o código de cada um e o que o agente faz no GitHub sem perguntar), aberta pela linha dela nas
 * Configurações; voltar reabre as Configurações no chat ou, pelo `/repositories` ([fromChat]),
 * o chat.
 */
@Serializable
data class ProjectsRoute(
    val fromChat: Boolean = false,
)

/** O formulário do projeto novo, aberto por "Novo projeto" na tela "Projetos"; criado, os detalhes do projeto o substituem. */
@Serializable
data object NewProjectRoute

/** A página "Provedores", aberta pela linha dela nas Configurações; voltar reabre as Configurações no chat. */
@Serializable
data class ProvidersRoute(
    /** Aberta pelo atalho do chat (erro do modelo, sem provedor): o voltar reabre o chat. */
    val fromChat: Boolean = false,
    /**
     * Aberta por outra tela que não é o chat nem as Configurações (execução que falhou, "Executar agora", pedido de
     * transcrição, aviso de Conexões, Vault, Agentes): o voltar volta a ela.
     */
    val fromScreen: Boolean = false,
)

/**
 * A tela "Agentes" (spec #509), com o modelo padrão e o saldo grátis no topo; a linha dela nas Configurações abre sem
 * flag (o voltar reabre as Configurações). [fromChat] e [fromScreen] valem como em [ProvidersRoute]: o erro de modelo
 * aposentado leva para cá.
 */
@Serializable
data class AgentsRoute(
    val fromChat: Boolean = false,
    val fromScreen: Boolean = false,
)

/** A tela do computador. O voltar reabre o que estava aberto por cima: as Configurações ou o chat. */
@Serializable
data class ComputerRoute(
    val fromSettings: Boolean = false,
    val fromChat: Boolean = false,
)
