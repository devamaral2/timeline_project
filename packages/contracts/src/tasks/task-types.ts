/** Quem executa a tarefa. */
export type TaskActor = "human" | "agent";

export type HumanTaskKind = "common" | "meal" | "sleep" | "training";

/**
 * Um pedido ao agente, a tarefa agendada (`cron`) ou uma execucao dela (`cron_run`, ADR 0036). `request` e so o
 * pedido da edicao por IA, da voz e do pedido de uma tarefa de agente; `chat` e a
 * conversa do assistente, uma tarefa que cresce a cada turno (ADR 0026);
 * `save_content` e a pagina de texto guardada pela extensao; `save_content_with_transcription` e o video do YouTube guardado
 * para transcrever; `deploy` e a tarefa que acompanha uma execucao do pipeline local de deploy (ADR 0031).
 */
export type AgentRequestKind =
  | "request"
  | "chat"
  | "save_content"
  | "save_content_with_transcription"
  | "search_request"
  | "build_request"
  | "inquiry_request"
  | "review_request"
  | "cron"
  | "cron_run"
  | "deploy";

/**
 * `step` e o passo em que um pedido se desdobra; nao aparece na agenda nem na
 * lista de pedidos. `save_content` e `save_content_with_transcription` tambem
 * ficam fora da agenda (ADR 0021), mas aparecem na lista de pedidos; `deploy` tambem fica fora da agenda e aparece na
 * lista de tarefas e na gaveta de execucao enquanto roda. `cron` fica fora da agenda e da lista de pedidos e aparece na
 * lista de tarefas; `cron_run` nao aparece em listagem nenhuma, so dentro da tarefa agendada (ADR 0036).
 */
export type AgentTaskKind = AgentRequestKind | "step";

export type TaskKind = HumanTaskKind | AgentTaskKind;

/**
 * Os estados de uma tarefa de pessoa. `toDefine` ainda nao tem data; `inHold`
 * espera por algo de fora; `missed` e marca manual de nao realizado. "Agendado"
 * e "atrasado" nao sao estados: a tela calcula pelas datas.
 */
export type HumanTaskStatus = "todo" | "toDefine" | "doing" | "inHold" | "done" | "cancel" | "missed";

/** Nenhum deles e igual a um status de pessoa: lendo so o status, sabe-se quem executou. */
export type AgentTaskStatus =
  | "preparing"
  | "queued"
  | "starting"
  | "running"
  | "waiting"
  | "awaiting_transcription"
  | "completed"
  | "interrupted"
  | "failed"
  | "cancelled"
  | "rolled_back";

export type TaskStatus = HumanTaskStatus | AgentTaskStatus;

/**
 * O que o usuario decidiu do pedido de agente que terminou: ainda por olhar, revisado ou guardado. So o pedido
 * (nem passo, nem tarefa agendada, nem execucao dela) num status final tem.
 */
export type TaskSituation = "to_review" | "reviewed" | "bookmarked";

export type TaskPriority = "urgent" | "high" | "medium" | "low";

/** O que uma tarefa faz com um artefato. */
export type TaskArtifactRelation = "creates" | "updates" | "uses" | "deletes";
