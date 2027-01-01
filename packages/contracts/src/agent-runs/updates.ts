import { z } from "zod";
import { CONTENT_SOURCES } from "../agent/prompt-injection";
import { PERSON_AGENT_ICONS } from "../person-agents";
import {
  answerToSchema,
  cacheTtlKindSchema,
  modelEffortSchema,
  modelProviderSchema,
  modelSelectionSchema,
  requestEntitySchema,
  requestQueryResultSchema,
  requestStatusSchema,
  turnOptionSchema,
} from "../schemas";

/**
 * O vocabulario das atualizacoes de uma execucao de agente: o `type` de cada linha do log (`AgentRunUpdateDto.type`) e a
 * forma do `data` dela. O log e do worker e e lido pela API; este arquivo e o acordo entre os dois e os clientes. O
 * `type` e a unica chave: nao ha versao no dado, uma forma nova ganha um `type` novo.
 *
 * Um tipo conhecido tem a forma abaixo; a API nao rejeita um tipo que nao conhece (o cliente o ignora), por isso
 * `parseAgentRunUpdateData` devolve `undefined` para ele em vez de recusar.
 */

/** Quem o Roteador escolheu para tratar o pedido; `ask`: ele perguntou a pessoa o que fazer (ADR 0075). */
export const routingDestinationSchema = z.enum(["query", "write", "config", "agent", "ask"]);

/**
 * Os papeis do agente geral (ADR 0051): o conjunto de capabilities, MCPs e instrucoes que uma execucao recebe. A ordem e a do mais
 * restrito ao mais amplo: cada um contem o anterior. A lista mora aqui; quem nao pode importar os contratos (o `packages/agents`, que
 * os agentes nao conhecem, e o `apps/mcp`, que nao tem dependencia de workspace) repete a sua, e `test/general-agent` confere que
 * sao iguais.
 */
export const ROLES = ["organizador", "researcher", "coder"] as const;
export const agentRoleSchema = z.enum(ROLES);
export type AgentRole = z.infer<typeof agentRoleSchema>;

/** O papel na duvida (ADR 0051): `researcher` contem o organizador, e errar para ele custa so tokens. */
export const FALLBACK_ROLE: AgentRole = "researcher";

/**
 * O retrato do agente da pessoa que o Roteador escolheu (spec #509): como ele era quando foi escolhido. A nova tentativa
 * trabalha com ele e a conversa antiga mostra o nome da epoca, ainda que o agente mude ou seja removido.
 */
export const routedAgentSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  icon: z.enum(PERSON_AGENT_ICONS),
  /** O que ele pode usar. */
  role: agentRoleSchema,
  /** "Como trabalhar", ja sanitizado; vazio quando a pessoa nao disse. */
  how: z.string(),
  /** O modelo proprio dele; `null` segue a conversa. */
  model: modelSelectionSchema.nullable(),
  /**
   * O que ele pode usar dentro do papel (`AgentFeatureId`); ausente, tudo o que o papel oferece. Texto livre aqui: o retrato antigo
   * continua legivel quando um recurso sai do app, e quem o le ignora o que nao conhece.
   */
  features: z.array(z.string().min(1)).optional(),
  /** Os programas que o terminal dele roda; ausente, qualquer um. */
  programs: z.array(z.string().min(1)).optional(),
  /** Os ids das skills instaladas que ele usa; ausente, nenhuma. A que foi removida depois é ignorada por quem a lê. */
  skills: z.array(z.string().min(1)).optional(),
}).strict();
export type RoutedAgent = z.infer<typeof routedAgentSchema>;

/** Por que o contexto foi resumido: o limite da janela, o estouro do provedor ou o pedido da pessoa (`/compact`). */
export const COMPACTION_TRIGGERS = ["auto", "overflow", "manual"] as const;
export const compactionTriggerSchema = z.enum(COMPACTION_TRIGGERS);
export type CompactionTrigger = z.infer<typeof compactionTriggerSchema>;

/** A resposta de uma pergunta da roteadora: sim ou nao, e quanta certeza ela tem. */
const routingAnswerSchema = z.object({
  choice: z.enum(["yes", "no"]),
  confidence: z.number().min(0).max(1),
  probability: z.number().min(0).max(1),
}).strict();

const count = z.number().int().min(0);

/** A origem de um conteudo de fora (`ContentOrigin`): nunca o conteudo; o endereco ja mascarado. */
const contentOrigin = {
  source: z.enum(CONTENT_SOURCES),
  tool: z.string().min(1),
  address: z.string().min(1).optional(),
};

export const agentRunUpdateDataSchemas = {
  // Ciclo de vida da execucao e do job (escritos pelo runtime de `packages/agents`).
  "run.queued": z.object({ kind: z.string().min(1) }).strict(),
  "run.resumed": z.object({ unansweredToolCalls: z.array(z.string()) }).strict(),
  "run.retry": z.object({ attempt: count, error: z.string().nullish() }).strict(),
  "run.finished": z.object({
    status: z.enum(["succeeded", "failed", "cancelled"]),
    error: z.string().nullish(),
  }).strict(),
  "job.lease_expired": z.object({ attempt: count }).strict(),

  // A conversa do agente. `message` e a forma que a API entrega ao cliente (papel e texto); a do banco guarda a
  // mensagem inteira do pi e nao sai dela.
  message: z.object({
    role: z.enum(["user", "assistant", "tool"]),
    text: z.string(),
    /** O raciocinio que o modelo mostrou nessa mensagem do assistente (os blocos `thinking`), quando ele pensou. */
    thinking: z.string().optional(),
    toolCalls: z.array(z.object({ id: z.string().optional(), name: z.string().optional() }).strict()).optional(),
    toolName: z.string().optional(),
    isError: z.boolean().optional(),
  }).strict(),
  // Nascem na montagem do papel do agente geral (ADR 0050), no worker. Nenhum cliente as mostra ainda: a aba "Processo" e a
  // conversa do Android ignoram o tipo que nao conhecem, e quem as mostrar traz o web e o Android juntos.
  /** Uma capability que a execucao pediu e nao teve (um servidor MCP sem variavel de ambiente ou fora do ar), com o motivo. */
  "capability.unavailable": z.object({ name: z.string().min(1), reason: z.string() }).strict(),
  /** Um servidor MCP externo conectou, com quantas tools entregou. */
  "mcp.connected": z.object({ server: z.string().min(1), tools: count }).strict(),
  /** O papel pedido nao pode rodar neste ambiente (o coder sem o box roda como researcher): o que rodou e por que. */
  "role.applied": z.object({ requested: agentRoleSchema, applied: agentRoleSchema, reason: z.string().min(1) }).strict(),
  // A conferencia de conteudo (spec #432), no worker: o registro de cada conteudo que nao chegou ao agente.
  /** Um conteudo de fora tentava dar ordens ao agente: a execucao parou (#449). */
  "content.blocked": z.object(contentOrigin).strict(),
  /** A conferencia nao respondeu, pelo motivo dito: o conteudo ficou retido e o agente seguiu sem ele. */
  "content.withheld": z.object({ ...contentOrigin, reason: z.string().min(1) }).strict(),
  /**
   * O computador da pessoa enquanto a execucao o espera (ADR 0064): ligando, esperando vaga (com quantos estao ligados e o
   * maximo), pronto, ou nao ligou (a execucao segue sem ele). Sem vaga, a execucao volta a fila e espera fora do worker.
   */
  "computer.state": z.object({
    state: z.enum(["waking", "waiting", "ready", "start_failed"]),
    awake: count.optional(),
    max: count.optional(),
  }).strict(),
  /**
   * Uma ferramenta da tela da execucao espera a pessoa devolver o controle (`waiting`), ou voltou a andar (`resumed`) (#438). A
   * conversa mostra a espera com o atalho para a tela; o fim da execucao tambem a encerra.
   */
  "screen.wait": z.object({ state: z.enum(["waiting", "resumed"]) }).strict(),
  /**
   * Uma escrita num servico externo com a chave da pessoa (ADR 0095): a operacao, o destino e o que aconteceu. `held`: retida,
   * nada saiu; `sent`: liberada e a caminho; `done` e `failed`: o desfecho (um `sent`
   * sem desfecho e uma chamada interrompida, que pode ou nao ter valido). `authorizedBy` diz o que a liberou: `rule`, o repositorio
   * escolhido; `permission`, o "sempre permitir" daquela operacao nele; `approval`, o sim da pessoa a este pedido. Nunca os parametros, o conteudo nem a chave.
   */
  "external.write": z.object({
    toolCallId: z.string().min(1),
    service: z.string().min(1),
    tool: z.string().min(1),
    operation: z.string().min(1),
    destination: z.object({ target: z.string().min(1), branch: z.string().min(1).optional(), number: z.number().int().min(1).optional() }).strict().optional(),
    outcome: z.enum(["held", "sent", "done", "failed"]),
    authorizedBy: z.enum(["rule", "permission", "approval"]).optional(),
  }).strict(),
  "message.discarded": z.object({ stopReason: z.string(), error: z.string().optional() }).strict(),
  text: z.object({ delta: z.string() }).strict(),
  "tool.started": z.object({ toolCallId: z.string(), name: z.string(), args: z.unknown().optional() }).strict(),
  "tool.finished": z.object({
    toolCallId: z.string(),
    name: z.string(),
    isError: z.boolean(),
    replayed: z.boolean().optional(),
  }).strict(),

  // O que o produto registra sobre o pedido (D5 do plano da #352).
  "routing.decision": z.object({
    destination: routingDestinationSchema,
    confidence: z.number().min(0).max(1),
    /** Por pergunta, nos logs do JEV; a roteadora de hoje responde um rotulo (`label`), entao fica vazio. */
    answers: z.record(z.string(), routingAnswerSchema),
    latencyMs: count,
    /** O modelo da roteadora; `null` quando ela nao foi consultada. */
    model: z.string().nullable(),
    /**
     * `router`: a roteadora decidiu; `forced`: o usuario escolheu o destino; `fallback`: ela nao respondeu. `bonsai` (ADR 0056)
     * e `jev` (ADR 0020) so aparecem nos logs de roteadoras anteriores.
     */
    source: z.enum(["router", "bonsai", "jev", "forced", "fallback"]),
    reason: z.string().optional(),
    /** So no destino `agent`: o nivel de acesso com que o pedido roda. Ausente nos outros destinos e nos logs de antes dos papeis. */
    role: agentRoleSchema.optional(),
    /** Quem escolheu o papel: `router`, `forced` (o prefixo `fallback:`) ou `fallback` (a Conversa, sem resposta do Roteador). */
    roleSource: z.enum(["router", "bonsai", "jev", "forced", "fallback"]).optional(),
    /** O rotulo que o Roteador deu (`consulta`, `registro`, `config`, `conversa` ou `agente_1`, `agente_2`...). */
    label: z.string().optional(),
    /** O agente da pessoa que atende o pedido; ausente quando quem responde e a Conversa ou um destino do app. */
    agent: routedAgentSchema.optional(),
    /** No destino `ask`: a pergunta do Roteador e as opcoes, ja mascaradas. */
    question: z.object({ text: z.string().min(1), options: z.array(turnOptionSchema).min(2).max(3) }).strict().optional(),
    /** Este turno responde a pergunta do Roteador da execucao `runId`; com `optionId`, por uma opcao tocada. */
    replyTo: answerToSchema.partial({ optionId: true }).optional(),
  }).strict(),
  /** Um passo do pedido (`RequestStepDto`): o mesmo `id` abre e fecha. */
  "step.started": stepShape(),
  "step.finished": stepShape(),
  /** Uma tarefa ou artefato que o pedido tocou; o nome sai do `app.db` na leitura, por isso e opcional aqui. */
  "entity.touched": requestEntitySchema.extend({ name: z.string().optional() }).strict(),
  usage: z.object({
    provider: modelProviderSchema,
    model: z.string(),
    inputTokens: count,
    outputTokens: count,
    costUsd: z.number().min(0),
    round: z.number().int().min(1).optional(),
    cacheReadTokens: count.optional(),
    cacheWriteTokens: count.optional(),
    cacheWrite1hTokens: count.optional(),
    /** Economia liquida do cache na rodada (USD); negativa quando a escrita fria custa mais que o desconto de leitura. */
    cacheSavingsUsd: z.number().finite().optional(),
    /** Economia bruta das leituras de cache (USD, >= 0). */
    cacheReadSavingsUsd: z.number().min(0).optional(),
    /** Sobretaxa de escrita de cache (USD, >= 0). */
    cacheWritePremiumUsd: z.number().min(0).optional(),
    cacheTtlSeconds: z.number().int().min(1).optional(),
    cacheExpiresAt: z.string().optional(),
    cacheTtlKind: cacheTtlKindSchema.optional(),
    /** Uma chamada que nao e rodada do agente (o resumo de uma compactacao, o titulo da conversa): so soma nos totais. */
    purpose: z.enum(["compaction", "title"]).optional(),
    /** A primeira chamada depois de uma compactacao: o cache do prompt recomeca, entao a taxa de acerto cai sem ser defeito. */
    afterCompaction: z.literal(true).optional(),
  }).strict(),
  /**
   * O contexto da execucao foi trocado por um resumo (item 6.1 do TDD de #390): "Contexto resumido (X -> Y tokens)". So os
   * tamanhos saem para o cliente; o resumo fica no log do runtime, que e de onde a retomada o le.
   */
  compaction: z.object({
    tokensBefore: count,
    tokensAfter: count,
    trigger: compactionTriggerSchema,
  }).strict(),
  progress: z.object({ text: z.string().min(1) }).strict(),
  title: z.object({ text: z.string().min(1) }).strict(),
  "answered.by": z.object({
    provider: modelProviderSchema,
    model: z.string().min(1),
    effort: modelEffortSchema,
  }).strict(),
  /** A fala virou um comando; o `command` e a forma de `packages/voice`, que o contrato nao conhece. */
  "voice.parsed": z.object({
    command: z.record(z.string(), z.unknown()),
    latencyMs: count,
    model: z.string(),
  }).strict(),
} as const;

function stepShape() {
  return z.object({
    id: z.string().min(1),
    agent: z.string().min(1),
    label: z.string(),
    status: requestStatusSchema,
    errorCode: z.string().optional(),
    result: requestQueryResultSchema.optional(),
  }).strict();
}

export type AgentRunUpdateType = keyof typeof agentRunUpdateDataSchemas;

/** O `data` de uma atualizacao do tipo `T`. */
export type AgentRunUpdateData<T extends AgentRunUpdateType> = z.infer<(typeof agentRunUpdateDataSchemas)[T]>;

export const AGENT_RUN_UPDATE_TYPES = Object.keys(agentRunUpdateDataSchemas) as AgentRunUpdateType[];

export function isAgentRunUpdateType(type: string): type is AgentRunUpdateType {
  return Object.hasOwn(agentRunUpdateDataSchemas, type);
}

/** Confere o `data` contra o tipo; `undefined` quando o tipo nao e deste vocabulario. */
export function parseAgentRunUpdateData(type: string, data: unknown) {
  if (!isAgentRunUpdateType(type)) return undefined;
  return agentRunUpdateDataSchemas[type].safeParse(data);
}

/** Uma atualizacao inteira, como o cliente a recebe, com o `data` da forma do `type`. */
export const typedAgentRunUpdateSchema = z.discriminatedUnion(
  "type",
  AGENT_RUN_UPDATE_TYPES.map((type) =>
    z.object({
      seq: z.number().int().min(1),
      type: z.literal(type),
      at: z.string(),
      data: agentRunUpdateDataSchemas[type],
    }).strict(),
  ) as unknown as [z.ZodObject, ...z.ZodObject[]],
);

/** Uma atualizacao do vocabulario, discriminada pelo `type`. */
export type TypedAgentRunUpdate = {
  [T in AgentRunUpdateType]: { seq: number; type: T; at: string; data: AgentRunUpdateData<T> };
}[AgentRunUpdateType];
