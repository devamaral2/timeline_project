import { z } from "zod";
import {
  answerToSchema,
  deployRunSnapshotSchema,
  localChatTurnReportSchema,
  modelSelectionSchema,
  requestEditEntityTypeSchema,
} from "../schemas";

/**
 * Os tipos de execucao de agente (`agent_runs.kind`) e o formato do `payload` de cada um. A API grava o payload ao criar
 * a execucao (ou o fluxo o relata) e o worker o le: este arquivo e o acordo entre os dois. O `kind` e a unica chave do
 * formato; nao ha numero de versao no payload, uma forma nova ganha um `kind` novo.
 *
 * O dono, o projeto, a conversa, a chave de idempotencia e o agente vivem em colunas da execucao, nao no payload.
 */

/** Um pedido ao agente de uso geral: o texto livre. */
const generalAgentPayload = z.object({ prompt: z.string().trim().min(1).max(20_000) }).strict();

/** Tela em que o usuario estava (`RequestScreenContext`): so ids, o agente busca os dados. */
const requestScreenContextSchema = z.object({ screen: z.string().min(1), entityId: z.string().min(1).optional() }).strict();

const requestText = z.string().trim().min(1).max(20_000);

/**
 * Um turno da conversa (`/api/requests`, `/api/requests/model`). `route`: `steps` e a escolha da roteadora e `model` a
 * do usuario por um modelo. O texto dos turnos anteriores vem da conversa, nao deste payload.
 */
const chatTurnPayload = z.object({
  text: requestText,
  route: z.enum(["steps", "model"]),
  context: requestScreenContextSchema.optional(),
  model: modelSelectionSchema.optional(),
  /** A opcao tocada de uma pergunta do Roteador (a API ja a conferiu). */
  answerTo: answerToSchema.optional(),
  /** A pessoa leu o aviso de dado sensivel e escolheu enviar mesmo assim (ADR 0062): vale so para esta mensagem. */
  allowSensitive: z.literal(true).optional(),
  /**
   * So o worker grava (ADR 0095): o turno que continua a conversa depois dos pedidos de aprovacao desta execucao. O `text` dele
   * e do produto, nao da pessoa.
   */
  continues: z.string().min(1).max(128).optional(),
}).strict();

/** A edicao por IA da entidade aberta na tela (`POST /api/requests/edit`). */
const entityEditPayload = z.object({
  text: requestText,
  entityType: requestEditEntityTypeSchema,
  entityId: z.string().min(1),
  model: modelSelectionSchema.optional(),
}).strict();

/** A fala que virou texto (`POST /api/requests/voice`). */
const voicePayload = z.object({ transcript: z.string().trim().min(1).max(20_000) }).strict();

/** Calcular os nutrientes de um alimento: o artefato e a revisao que o pedido viu. */
const foodGenerationPayload = z.object({
  artifactId: z.string().min(1),
  expectedRevision: z.number().int().min(0),
  name: z.string(),
  description: z.string(),
}).strict();

/** A alteracao de um arquivo de skill ou agente (`POST /api/ai/config/edit-request`); o caminho e relativo a pasta deles. */
const agentFileEditPayload = z.object({
  path: z.string().min(1).max(512),
  request: z.string().trim().min(1).max(4000),
}).strict();

/**
 * Uma execucao de tarefa agendada, como o claim do `agents.db` a grava: o instante que a motivou (nulo no "Executar agora",
 * que nao tem horario), o que a disparou (o horario marcado, a nova tentativa ou o botao) e qual tentativa ela e.
 */
const scheduledRunPayload = z.object({
  scheduledFor: z.iso.datetime({ offset: true }).nullable(),
  trigger: z.enum(["schedule", "retry", "manual"]),
  attempt: z.number().int().min(1),
  /** A instrucao que a pessoa mandou executar no "Executar agora": a edicao posterior da tarefa nao muda o que roda. */
  instruction: z.string().trim().min(1).max(20_000).optional(),
}).strict();

/** Formatar a transcricao que o servico local entregou: a execucao dela e o artefato que espera o texto. */
const transcriptionFormatPayload = z.object({
  transcriptionRunId: z.string().min(1),
  artifactId: z.string().min(1),
}).strict();

/** O video do YouTube a transcrever. O titulo, as tags e os metadados do pedido vao direto ao artefato, nao ao payload. */
const transcriptionPayload = z.object({ url: z.string().max(2048).regex(/^https?:\/\/\S+$/i) }).strict();

/** Um conteudo guardado (relato, nao execucao): de onde veio e o que e. */
const saveContentPayload = z.object({
  source: z.enum(["daily-reading", "whatsapp-summary"]),
  title: z.string().min(1).max(300),
  url: z.string().max(2048).regex(/^https?:\/\/\S+$/i).optional(),
}).strict();

/** Um turno do chat local relatado pelo desktop: a mensagem, a resposta e o resumo; a identidade e a fase ficam na execucao. */
const localChatTurnPayload = localChatTurnReportSchema.pick({
  message: true,
  answer: true,
  trace: true,
  model: true,
  effort: true,
  usage: true,
});

/** Geracao do guia inicial em portugues de um servico do Composio (`toolkit-guide`). */
const toolkitGuidePayload = z.object({
  toolkitSlug: z.string().trim().min(1).max(100),
}).strict();

export const agentRunPayloadSchemas = {
  "general-agent": generalAgentPayload,
  "chat-turn": chatTurnPayload,
  "entity-edit": entityEditPayload,
  voice: voicePayload,
  "food-generation": foodGenerationPayload,
  "agent-file-edit": agentFileEditPayload,
  "scheduled-run": scheduledRunPayload,
  "transcription-format": transcriptionFormatPayload,
  /** Relatado pelo pipeline: o payload e o ultimo instantaneo da execucao, que substitui o anterior. */
  deploy: deployRunSnapshotSchema,
  "save-content": saveContentPayload,
  /** O video do YouTube a transcrever (o pedido que o servico local reserva). */
  transcription: transcriptionPayload,
  "local-chat-turn": localChatTurnPayload,
  "toolkit-guide": toolkitGuidePayload,
} as const;

export type AgentRunKind = keyof typeof agentRunPayloadSchemas;

/** O payload de uma execucao do tipo `K`. */
export type AgentRunPayload<K extends AgentRunKind> = z.infer<(typeof agentRunPayloadSchemas)[K]>;

export const AGENT_RUN_KINDS = Object.keys(agentRunPayloadSchemas) as AgentRunKind[];

export function isAgentRunKind(kind: string): kind is AgentRunKind {
  return Object.hasOwn(agentRunPayloadSchemas, kind);
}

/** Confere o payload contra o tipo; `undefined` quando o tipo nao e de produto conhecido. */
export function parseAgentRunPayload(kind: string, payload: unknown) {
  if (!isAgentRunKind(kind)) return undefined;
  return agentRunPayloadSchemas[kind].safeParse(payload);
}
