import { z } from "zod";

/**
 * O protocolo worker <-> servico do agente (ADR 0050, `docs/tdd/servico-do-agente.md` item 2): um WebSocket por execucao,
 * `GET /v1/runs` com `Authorization: Bearer <AGENT_SERVICE_TOKEN>`, mensagens JSON validadas por estes esquemas. O modulo
 * nao importa o pi (so os tipos, apagados na compilacao): o worker e o servico usam os mesmos tipos.
 */

/** O caminho do WebSocket do servico. */
export const SERVICE_RUNS_PATH = "/v1/runs";

/** Quanto o servico espera o `persisted` de uma mensagem do assistente antes de encerrar com `end { reason: "error" }`. */
export const PERSISTED_TIMEOUT_MS = 30_000;

/**
 * Uma mensagem da transcricao (`AgentMessage` do pi: `user`, `assistant`, `toolResult`, `system`). O protocolo so confere o
 * `role`: o conteudo e do pi, e quem o le (o laco, o worker ao gravar) o trata como o pi o escreveu.
 */
export const transcriptMessageSchema = z.looseObject({ role: z.string() });
export type TranscriptMessage = z.infer<typeof transcriptMessageSchema>;

/** O modelo ja resolvido pelo worker: o servico o acha no catalogo do pi com as chaves que ele proprio tem. */
export const modelChoiceSchema = z.object({
  provider: z.string().min(1),
  model: z.string().min(1),
  effort: z.enum(["low", "medium", "high", "max"]),
});

/**
 * Os papeis do agente geral (ADR 0051): o servico sabe o que cada um usa; o worker so manda o nome. A unica lista do pacote e do
 * servico (o catalogo a le daqui); a dos contratos (`ROLES`) e a mesma, e `test/agent-service` confere. Os agentes nao importam os
 * contratos.
 */
export const ROLES = ["organizador", "researcher", "coder"] as const;
export const roleSchema = z.enum(ROLES);

/** Por que o contexto foi resumido (a lista dos contratos, `COMPACTION_TRIGGERS`, e a mesma): o limite da janela, o estouro ou o `/compact`. */
export const COMPACTION_TRIGGERS = ["auto", "overflow", "manual"] as const;
export const compactionTriggerSchema = z.enum(COMPACTION_TRIGGERS);
export type CompactionTrigger = z.infer<typeof compactionTriggerSchema>;

/** O ponto de retomada de uma compactacao: `seq` e quantas mensagens a transcricao tinha quando ela foi feita. */
export const compactionSeedSchema = z.object({
  seq: z.number().int().nonnegative(),
  summary: z.string(),
  firstKeptSeq: z.number().int().nonnegative(),
});
export type CompactionSeedMessage = z.infer<typeof compactionSeedSchema>;

export const startMessageSchema = z.object({
  type: z.literal("start"),
  runId: z.string().min(1),
  userId: z.string().min(1),
  projectId: z.string().nullish(),
  /**
   * O papel escolhido pelo JEV (ADR 0051). Com ele, o servico decide as capabilities, os MCPs, as instrucoes, o limite de turnos e
   * a compactacao, e ignora `capabilities`, `instructions` e `maxTurns` deste `start`, que ficam para quem ainda nao manda papel.
   */
  role: roleSchema.optional(),
  /**
   * Com papel, `false` diz que ninguem recebe a resposta de um `ask_user` (a execucao nao tem conversa): o papel fica sem a
   * capability `ask-user`. Sem o campo, o papel a tem. E a unica coisa da execucao, fora o nome do papel, que o worker diz.
   */
  askUser: z.boolean().optional(),
  model: modelChoiceSchema,
  /** A transcricao a retomar, como o worker a gravou; vazia numa execucao nova. */
  messages: z.array(transcriptMessageSchema).default([]),
  /** A primeira mensagem do usuario; numa retomada a transcricao ja a tem e ela nao e usada. */
  prompt: z.string(),
  /** O prompt de sistema base; as instrucoes das capabilities ativas vem depois dele. */
  instructions: z.string().optional(),
  /** As capabilities ativas nesta execucao, por nome. Um nome que o servico nao tem encerra a execucao com erro. */
  capabilities: z.array(z.string()).default([]),
  /**
   * A ultima compactacao que o worker gravou no log da execucao (item 6.1 do TDD). `messages` segue sendo a transcricao
   * inteira (a posicao de cada uma e o `seq` dela): o servico monta o contexto do modelo do resumo e da primeira mensagem
   * guardada em diante, igual na execucao e na retomada.
   */
  compaction: compactionSeedSchema.optional(),
  /** O token por execucao do MCP do app (ADR 0053): sem ele o servico nao monta a capability `app`. */
  mcpToken: z.string().optional(),
  /** Os turnos que as tentativas anteriores ja gastaram; sem valor, as chamadas ao modelo que a transcricao tem. */
  turnsUsed: z.number().int().nonnegative().optional(),
  maxTurns: z.number().int().positive().optional(),
  /** O id da sessao (cache de prompt dos provedores). */
  sessionId: z.string().optional(),
});
export type StartMessage = z.infer<typeof startMessageSchema>;

/**
 * O worker gravou a mensagem `seq` (a posicao dela na transcricao) no `agents.db`; com `target: "compaction"`, gravou a
 * compactacao de `seq` (o numero de mensagens que a transcricao tinha quando ela foi feita). Os dois contam separado: a
 * compactacao `n` e a mensagem `n` compartilham o numero.
 */
export const persistedMessageSchema = z.object({
  type: z.literal("persisted"),
  seq: z.number().int().nonnegative(),
  target: z.enum(["message", "compaction"]).optional(),
});
export type PersistedMessage = z.infer<typeof persistedMessageSchema>;

/** O dono cancelou, ou o worker perdeu a posse do job. */
export const cancelMessageSchema = z.object({ type: z.literal("cancel"), reason: z.string().optional() });
export type CancelMessage = z.infer<typeof cancelMessageSchema>;

/** A resposta do dono a um `ask_user`. Reservada: a resposta de hoje abre a execucao seguinte, que e um `start` novo. */
export const answerMessageSchema = z.object({ type: z.literal("answer"), text: z.string() });
export type AnswerMessage = z.infer<typeof answerMessageSchema>;

export const workerMessageSchema = z.discriminatedUnion("type", [
  startMessageSchema,
  persistedMessageSchema,
  cancelMessageSchema,
  answerMessageSchema,
]);
export type WorkerMessage = z.infer<typeof workerMessageSchema>;

/**
 * Uma atualizacao do laco, que o worker grava no log da execucao como `runAgent` grava hoje. `text`, `tool.*`,
 * `message.discarded` e `run.resumed` sao a conversa do pi; `role.applied`, `capability.unavailable` e `mcp.connected` sao do
 * produto e nascem no servico (fases 4 e 5): o worker as aceita, e so as grava quando o vocabulario do produto as tiver.
 */
export const loopUpdateSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), delta: z.string() }),
  z.object({ type: z.literal("tool.started"), toolCallId: z.string(), name: z.string(), args: z.unknown() }),
  z.object({
    type: z.literal("tool.finished"),
    toolCallId: z.string(),
    name: z.string(),
    isError: z.boolean(),
    replayed: z.boolean().optional(),
  }),
  z.object({ type: z.literal("message.discarded"), stopReason: z.string(), error: z.string().optional() }),
  z.object({ type: z.literal("run.resumed"), unansweredToolCalls: z.array(z.string()) }),
  z.object({ type: z.literal("role.applied"), requested: roleSchema, applied: roleSchema, reason: z.string() }),
  z.object({ type: z.literal("capability.unavailable"), name: z.string(), reason: z.string() }),
  z.object({ type: z.literal("mcp.connected"), server: z.string(), tools: z.number().int().nonnegative() }),
  /**
   * Uma tarefa ou artefato que uma ferramenta do app criou ou editou (P2), lido do resultado dela no servico. O worker nao o grava
   * como as outras: passa pela mesma porta do `domain-capability`, que nao repete (tipo, id, operacao) e confere o contrato.
   */
  z.object({
    type: z.literal("entity.touched"),
    kind: z.enum(["task", "artifact"]),
    id: z.string(),
    operation: z.enum(["create", "update"]),
    name: z.string().optional(),
    artifactType: z.string().optional(),
    linkedTo: z.array(z.object({ kind: z.enum(["task", "artifact"]), id: z.string() })),
  }),
]);
export type LoopUpdate = z.infer<typeof loopUpdateSchema>;

/** Uma mensagem nova da transcricao; o worker a grava e responde `persisted`. */
export const serviceMessageMessageSchema = z.object({
  type: z.literal("message"),
  seq: z.number().int().nonnegative(),
  message: transcriptMessageSchema,
});
export type ServiceMessageMessage = z.infer<typeof serviceMessageMessageSchema>;

/**
 * O servico trocou o comeco do contexto por um resumo (item 6.1 do TDD). `seq` e quantas mensagens a transcricao tinha
 * (a compactacao vem entre a mensagem `seq - 1` e a `seq`); `firstKeptSeq`, a primeira mensagem que fica fora do resumo.
 * O worker grava no log, sem mexer na transcricao, e responde `persisted` com `target: "compaction"`.
 */
export const compactionMessageSchema = z.object({
  type: z.literal("compaction"),
  seq: z.number().int().nonnegative(),
  summary: z.string(),
  firstKeptSeq: z.number().int().nonnegative(),
  tokensBefore: z.number().int().nonnegative(),
  tokensAfter: z.number().int().nonnegative(),
  trigger: compactionTriggerSchema,
});
export type CompactionMessage = z.infer<typeof compactionMessageSchema>;

export const updateMessageSchema = z.object({ type: z.literal("update"), update: loopUpdateSchema });
export type UpdateMessage = z.infer<typeof updateMessageSchema>;

/** O gasto de uma chamada ao modelo, como o `cache-metrics` o registra. */
export const usageMessageSchema = z.object({
  type: z.literal("usage"),
  purpose: z.enum(["turn", "compaction"]).default("turn"),
  /** A rodada (1-based) das chamadas que gastaram token; a chamada do resumo (`purpose: "compaction"`) nao e rodada. */
  round: z.number().int().positive().optional(),
  usage: z.object({
    input: z.number(),
    output: z.number(),
    cacheRead: z.number(),
    cacheWrite: z.number(),
    totalTokens: z.number().optional(),
    cost: z.number().optional(),
  }),
});
export type UsageMessage = z.infer<typeof usageMessageSchema>;

/** O agente chamou `ask_user`: a pergunta que a pessoa le. O servico encerra em seguida com `end { reason: "done" }`. */
export const awaitingUserMessageSchema = z.object({
  type: z.literal("awaiting_user"),
  question: z.string(),
  toolCallId: z.string(),
});
export type AwaitingUserMessage = z.infer<typeof awaitingUserMessageSchema>;

export const END_REASONS = ["done", "turn_limit", "cancelled", "error"] as const;
export const endMessageSchema = z.object({
  type: z.literal("end"),
  reason: z.enum(END_REASONS),
  /** O texto do erro, com `reason: "error"`. */
  message: z.string().optional(),
  /** Uma nova tentativa pode dar certo (erro do modelo). `false`: o worker falha a execucao sem tentar de novo. */
  retryable: z.boolean().optional(),
});
export type EndMessage = z.infer<typeof endMessageSchema>;
export type EndReason = (typeof END_REASONS)[number];

export const serviceMessageSchema = z.discriminatedUnion("type", [
  serviceMessageMessageSchema,
  compactionMessageSchema,
  updateMessageSchema,
  usageMessageSchema,
  awaitingUserMessageSchema,
  endMessageSchema,
]);
export type ServiceMessage = z.infer<typeof serviceMessageSchema>;

/** Le uma mensagem do worker; `undefined` se nao e JSON ou nao e do protocolo. */
export function parseWorkerMessage(raw: string): WorkerMessage | undefined {
  return parse(workerMessageSchema, raw);
}

/** Le uma mensagem do servico; `undefined` se nao e JSON ou nao e do protocolo. */
export function parseServiceMessage(raw: string): ServiceMessage | undefined {
  return parse(serviceMessageSchema, raw);
}

function parse<S extends z.ZodType>(schema: S, raw: string): z.output<S> | undefined {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return undefined;
  }
  const parsed = schema.safeParse(json);
  return parsed.success ? parsed.data : undefined;
}

/** A mensagem como vai no fio. */
export function encodeMessage(message: WorkerMessage | ServiceMessage): string {
  return JSON.stringify(message);
}
