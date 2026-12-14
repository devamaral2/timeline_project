/**
 * De quem e a tarefa. So a de pessoa mora em `app.db` (o trabalho de agente e do `agents.db`, ADR 0038); o campo
 * continua no fio, sempre `"human"`, para os clientes ja instalados (Android, desktop) que o leem.
 */
export type TaskActor = "human";

export type HumanTaskKind = "common" | "meal" | "sleep" | "training";

export type TaskKind = HumanTaskKind;

/**
 * Os estados de uma tarefa de pessoa (ADR 0047): `todo` e Em aberto, `reserved` e Reservada (deixada para depois, nunca
 * tem data), `done` e Feito e `cancel` e Cancelada. Sem status, a tarefa e de referencia ("Sem status"): so marca um
 * horario na agenda. "Atrasado" nao e estado: a tela calcula pelas datas.
 */
export type HumanTaskStatus = "todo" | "reserved" | "done" | "cancel";

export type TaskStatus = HumanTaskStatus;

/**
 * O que o usuario decidiu da conversa ou da execucao que terminou: ainda por olhar, revisada ou guardada. Vive na
 * conversa (`agent_conversations.meta`) e na execucao (`agent_runs.meta`); a tarefa de pessoa nao tem.
 */
export type TaskSituation = "to_review" | "reviewed" | "bookmarked";

export type TaskPriority = "urgent" | "high" | "medium" | "low";

/** O que uma tarefa faz com um artefato. */
export type TaskArtifactRelation = "creates" | "updates" | "uses" | "deletes";
