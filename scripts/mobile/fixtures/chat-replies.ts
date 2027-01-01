/**
 * Fixtures do Roteador na conversa (spec #509): os textos e as regras do web (`chat-replies.ts`) sobre quem respondeu, a
 * pergunta com opções e o estado "Escolhendo o agente...", e as respostas de `GET /api/requests/{id}` de uma conversa com
 * essa pergunta.
 */
import { requestSchema, modelOptionsSchema } from "../../../packages/contracts/src/schemas";
import type { LocalResponderDto } from "../../../packages/contracts/src/tasks/local-chat-report";
import type { TurnAgentDto, TurnOptionDto, TurnResponderDto } from "../../../packages/contracts/src/agent/request.dto";
import {
  choosingAgent, REPLY_TEXTS, replierOf, replyFooter, replyText, withoutUnsentAnswers,
} from "../../../apps/web/src/lib/agent-chat/chat-replies";
import type { AgentChatMessage } from "../../../apps/web/src/lib/agent-chat/chat-types";
import { PERSONAL_PROJECT } from "./project";

const CONVERSATION = "R00000000000000000000000A1";
const AT = "2026-09-14T14:48:00.000Z";
const QUESTION = "O que você quer fazer com a viagem para Recife?";

const RESEARCHER: TurnAgentDto = { id: "ag-researcher", name: "Pesquisador", icon: "search" };
const REMOVED: TurnAgentDto = { id: "ag-gone", name: "Roteirista", icon: "plane" };
const OPTIONS: TurnOptionDto[] = [
  { id: "1", text: "Pesquisar voos e hotéis", agent: RESEARCHER },
  { id: "2", text: "Conferir o roteiro pronto", agent: REMOVED },
  { id: "3", text: "Pôr as datas na agenda" },
];
const HAIKU: TurnResponderDto = { provider: "anthropic", model: "claude-haiku-5-5", effort: "medium" };
const RESEARCH_MODEL: TurnResponderDto = { provider: "openrouter", model: "x-ai/grok-4.7", effort: "high" };

type Turn = Record<string, unknown> & { id: string; text: string };

const turn = (input: Turn) => ({
  runId: `run-${input.id}`, route: "steps", status: "completed", createdAt: AT, finishedAt: AT, steps: [], entities: [], ...input,
});

/** A conversa como a API a lê: o topo espelha o último turno. */
function conversation(...turns: ReturnType<typeof turn>[]) {
  const last = turns[turns.length - 1] as Record<string, unknown>;
  return requestSchema.parse({
    id: CONVERSATION, kind: "chat", route: "steps", status: last.status, title: "Viagem", project: PERSONAL_PROJECT,
    createdAt: AT, updatedAt: AT, text: last.text, turnId: last.id, turns, steps: last.steps, entities: last.entities,
    ...(last.message ? { message: last.message } : {}),
    ...(last.options ? { options: last.options } : {}),
    ...(last.trace ? { trace: last.trace } : {}),
    ...(last.errorCode ? { errorCode: last.errorCode } : {}),
  });
}

const routingTrace = (status: "running" | "done") => ({
  route: "steps", status: "running", startedAt: AT, durationMs: 1, fields: [],
  entries: [{ id: "r", kind: "routing", label: "Roteamento do pedido", status, startedAt: AT }],
});

const asked = turn({ id: "t1", text: "Veja a viagem para Recife", status: "waiting", message: QUESTION, options: OPTIONS, finishedAt: undefined });
const answeredQuestion = turn({ id: "t1", text: "Veja a viagem para Recife", message: QUESTION, options: OPTIONS });
const answer = turn({ id: "t2", text: "Pôr as datas na agenda", message: "Pronto. A viagem ficou na agenda.", answeredBy: HAIKU });
const secondQuestion = turn({ id: "t3", text: "E o resto?", status: "waiting", message: "Qual resto?", options: OPTIONS, finishedAt: undefined });
const researched = turn({ id: "t2", text: "Pesquisar voos e hotéis", message: "Achei três voos diretos.", agent: RESEARCHER, answeredBy: RESEARCH_MODEL });

const process = (id: string, request: unknown): AgentChatMessage => ({ id: `${id}-process`, role: "process", request }) as AgentChatMessage;
const user = (id: string, text: string, runId?: string): AgentChatMessage =>
  ({ id, role: "user", text, ...(runId ? { answerTo: { runId, optionId: "1" } } : {}) });
/** `reuseMessageId`: a falha de rede, em que o turno pode estar rodando; sem ele, o turno terminou sem resposta. */
const error = (id: string, reuseMessageId = false): AgentChatMessage =>
  ({ id: `${id}-error`, role: "error", text: "Não deu", retryText: "x", messageId: id, reuseMessageId });

/** Uma pergunta (índice 1) seguida de cada jeito de responder, ou de não responder. */
const THREADS: AgentChatMessage[][] = [
  [user("m1", "Veja"), process("m1", conversation(asked))],
  [user("m1", "Veja"), process("m1", conversation(asked)), user("m2", "Quero só o hotel"), process("m2", null)],
  [user("m1", "Veja"), process("m1", conversation(asked)), user("m2", "Quero só o hotel")],
  [user("m1", "Veja"), process("m1", conversation(asked)), user("m2", "Pesquisar voos e hotéis", "run-t1"), error("m2")],
  [
    user("m1", "Veja"), process("m1", conversation(asked)), user("m2", "Pesquisar voos e hotéis", "run-t1"), error("m2"),
    user("m3", "Pôr as datas na agenda", "run-t1"), process("m3", null),
  ],
  // O turno aceito que falhou não responde; o da conexão perdida ainda pode estar rodando.
  [user("m1", "Veja"), process("m1", conversation(asked)), user("m2", "Pesquisar voos e hotéis", "run-t1"), process("m2", null), error("m2")],
  [user("m1", "Veja"), process("m1", conversation(asked)), user("m2", "Quero só o hotel"), process("m2", null), error("m2", true)],
  [
    user("m1", "Veja"), process("m1", conversation(asked)), user("m2", "Quero só o hotel"), process("m2", null), error("m2"),
    user("m3", "Só o hotel, por favor"), process("m3", null), error("m3"),
  ],
  [
    user("m1", "Veja"), process("m1", conversation(asked)), user("m2", "Quero só o hotel"), process("m2", null),
    user("m3", "E o voo?"), process("m3", null), error("m3"),
  ],
];

const CHOOSING: AgentChatMessage[][] = [
  [user("m1", "Monte o jantar")],
  [user("m1", "Monte o jantar"), process("m1", null)],
  [user("m1", "Monte o jantar"), process("m1", conversation(turn({ id: "t1", text: "x", status: "running", trace: routingTrace("running") })))],
  [user("m1", "Monte o jantar"), process("m1", conversation(turn({ id: "t1", text: "x", status: "running", trace: routingTrace("done") })))],
  [user("m1", "Monte o jantar"), process("m1", conversation(turn({ id: "t1", text: "x", status: "running" })))],
  [user("m1", "Pesquisar voos e hotéis", "run-t1"), process("m1", null)],
];

const companies = modelOptionsSchema.parse({
  default: { provider: "anthropic", model: "claude-haiku-5-5", effort: "medium" },
  companies: [
    {
      id: "anthropic", name: "Anthropic",
      models: [{
        id: "anthropic/claude-haiku-5-5", name: "Claude Haiku 5.5",
        connections: [
          { provider: "anthropic", name: "Anthropic", model: "claude-haiku-5-5", efforts: ["low", "medium"], fast: false, ultracode: false },
          { provider: "claude_code", name: "Claude (local)", model: "haiku", efforts: ["low", "medium"], fast: false, ultracode: false },
        ],
      }],
    },
  ],
}).companies;

const RESPONDERS: TurnResponderDto[] = [
  HAIKU,
  RESEARCH_MODEL,
  { provider: "claude_code", model: "haiku", effort: "low" },
  { provider: "claude_code", model: "opus" },
  { provider: "anthropic", model: "claude-haiku-5-5" },
  { provider: "groq", model: "llama-9", effort: "xhigh" },
  { provider: "anthropic" },
  // O modelo num computador que desligou (ADR 0107): já não está nas opções.
  { provider: "machine-00000000-0000-4000-8000-000000000001", model: "bonsai-2-9b", effort: "medium" },
];

/** O chat local: o modelo do computador e os programas dele, com e sem o modelo relatado. */
const LOCAL_REPLIES: [TurnResponderDto, LocalResponderDto][] = [
  [{ provider: "local-model", model: "Bonsai 2 9B" }, { program: "local-model", model: "Bonsai 2 9B" }],
  [{ provider: "anthropic", model: "claude-haiku-5-5" }, { program: "claude", model: "claude-haiku-5-5" }],
  [{ provider: "openai" }, { program: "codex" }],
];

export function chatRepliesFixtures(): Record<string, unknown> {
  return {
    "chat-replies-texts": REPLY_TEXTS,
    "chat-request-router-question": conversation(asked),
    "chat-request-router-choosing": conversation(turn({ id: "t1", text: "Veja a viagem para Recife", status: "running", finishedAt: undefined, trace: routingTrace("running") })),
    "chat-request-router-answered": conversation(answeredQuestion, researched),
    "chat-request-router-answered-elsewhere": conversation(answeredQuestion, answer),
    "chat-request-router-failed": conversation(
      answeredQuestion,
      turn({ id: "t2", text: "Pesquisar voos e hotéis", status: "failed", errorCode: "internal", answerTo: { runId: "run-t1", optionId: "1" } }),
    ),
    "chat-request-router-cancelled": conversation(
      answeredQuestion,
      turn({ id: "t2", text: "Pesquisar voos e hotéis", status: "cancelled", errorCode: "cancelled", answerTo: { runId: "run-t1", optionId: "1" } }),
    ),
    "chat-request-router-conversation": conversation(answeredQuestion, answer, secondQuestion),
    // Uma opção com cara de comando ou de link continua sendo a resposta.
    "chat-request-router-command-options": conversation(turn({
      id: "t1", text: "Veja", status: "waiting", message: QUESTION, finishedAt: undefined,
      options: [{ id: "1", text: "/model" }, { id: "2", text: "https://youtu.be/dQw4w9WgXcQ" }],
    })),
    "chat-request-agent-asks": conversation(
      turn({ id: "t1", text: "marque um horário", status: "waiting", message: "Para que dia?", agent: RESEARCHER, answeredBy: HAIKU, finishedAt: undefined }),
    ),
    "chat-reply-companies": companies,
    "chat-replies-functions": {
      replierOf: [{}, { agent: RESEARCHER }, { agent: REMOVED }, { options: OPTIONS }, { options: OPTIONS, agent: RESEARCHER }]
        .map((input) => ({ args: [input], result: replierOf(input) })),
      replyFooter: [
        ...RESPONDERS.map((responder) => ({ args: [companies, responder], result: replyFooter(companies, responder) ?? null })),
        ...LOCAL_REPLIES.map(([responder, local]) => ({ args: [companies, responder, local], result: replyFooter(companies, responder, local) ?? null })),
      ],
      replyText: THREADS.flatMap((messages) =>
        [undefined, "m2", "m3"].map((pendingId) => ({ args: [messages, 1, pendingId ?? null], result: replyText(messages, 1, pendingId) ?? null }))),
      withoutUnsentAnswers: THREADS.flatMap((messages) =>
        ["run-t1", "run-outro"].map((runId) => ({ args: [messages, runId], result: withoutUnsentAnswers(messages, runId).map((message) => message.id) }))),
      choosingAgent: CHOOSING.map((messages) => ({ args: [messages, "m1"], result: choosingAgent(messages, "m1") })),
    },
  };
}
