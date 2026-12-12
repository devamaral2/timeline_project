/**
 * Fixtures da gaveta de execução (ticket 67): as respostas de `GET /api/tasks/tracked` com tarefas de agente em
 * andamento e, desde o S31c (spec 346), as de `GET /api/requests` com as conversas, validadas pelos schemas do contrato, e
 * as saídas das funções do web que decidem o que a gaveta mostra (`executionRunsOf(cards, requests)`, `shownRowCount`,
 * `drawerGrows`).
 */
import { requestSchema, taskCardSchema } from "../../../packages/contracts/src/schemas";
import { drawerGrows, executionRunsOf, shownRowCount, EXECUTION_PEEK, type ExecutionDrawerMode } from "../../../apps/web/src/lib/tasks/execution-runs";
import { AGENT_SKILLS_PROJECT, PERSONAL_PROJECT, TIMELINE_PROJECT } from "./project";

type CardInput = Record<string, unknown> & { id: string; name: string };

function card(input: CardInput) {
  return taskCardSchema.parse({
    actor: "agent",
    kind: "request",
    priority: "medium",
    description: "",
    project: PERSONAL_PROJECT,
    longRunning: false,
    notifyOffsetsMinutes: [],
    tags: [],
    artifactTypes: [],
    revision: 1,
    createdAt: "2026-09-14T14:00:00.000Z",
    updatedAt: "2026-09-14T14:00:00.000Z",
    ...input,
  });
}

/**
 * O que a lista de acompanhadas devolve com agentes ativos, fora da ordem de propósito: cinco execuções em andamento
 * (uma de cada status do grupo, com projetos diferentes), mais o que a gaveta não mostra (um passo, uma tarefa
 * agendada e uma execução dela, um pedido esperando a pessoa, um concluído e uma tarefa de pessoa).
 */
const mixed = [
  card({ id: "run-old", name: "Montar relatório", kind: "build_request", status: "queued", startedAt: "2026-09-14T14:10:00.000Z", project: TIMELINE_PROJECT }),
  card({ id: "run-newest", name: "Buscar passagens", kind: "search_request", status: "running", startedAt: "2026-09-14T14:58:00.000Z", project: AGENT_SKILLS_PROJECT }),
  card({ id: "step-1", name: "Passo: abrir o site", kind: "step", status: "running", startedAt: "2026-09-14T14:59:00.000Z" }),
  card({ id: "run-mid", name: "Resumir os e-mails da semana", kind: "request", status: "starting", startedAt: "2026-09-14T14:40:00.000Z" }),
  card({ id: "cron-1", name: "Backup diário", kind: "cron", status: "running", startedAt: "2026-09-14T14:30:00.000Z" }),
  card({ id: "cron-run-1", name: "Backup diário", kind: "cron_run", status: "running", startedAt: "2026-09-14T14:31:00.000Z" }),
  card({ id: "run-preparing", name: "Entender o pedido", kind: "request", status: "preparing", startedAt: "2026-09-14T14:50:00.000Z" }),
  card({ id: "waiting-1", name: "Qual hotel prefere?", kind: "inquiry_request", status: "waiting", startedAt: "2026-09-14T14:55:00.000Z" }),
  card({ id: "done-1", name: "Resumo pronto", kind: "review_request", status: "completed", startedAt: "2026-09-14T13:00:00.000Z" }),
  card({ id: "run-nostart", name: "Sem início ainda", kind: "request", status: "queued" }),
  card({ id: "human-1", name: "Revisar contrato", actor: "human", kind: "common", status: "doing", startedAt: "2026-09-14T14:00:00.000Z" }),
];

/** A mesma lista depois de a execução mais recente terminar. */
const afterFinish = mixed.map((item) => (item.id === "run-newest" ? card({ ...item, status: "completed" }) : item));

/** Só uma execução em andamento. */
const single = [card({ id: "run-only", name: "Buscar passagens", kind: "search_request", status: "running", startedAt: "2026-09-14T14:58:00.000Z" })];

/**
 * O conteúdo guardado (ADR 0021) não tem situação e entra na gaveta enquanto anda: o vídeo esperando a transcrição e a
 * página que ainda grava; a página guardada já pronta e o passo ficam de fora.
 */
const saved = [
  card({ id: "video-waiting", name: "Vídeo na fila de transcrição", kind: "save_content_with_transcription", status: "awaiting_transcription", startedAt: "2026-09-14T14:20:00.000Z" }),
  card({ id: "page-running", name: "Página guardando", kind: "save_content", status: "running", startedAt: "2026-09-14T14:30:00.000Z" }),
  card({ id: "page-done", name: "Página guardada", kind: "save_content", status: "completed", startedAt: "2026-09-14T14:40:00.000Z" }),
  card({ id: "step-saved", name: "Passo", kind: "step", status: "running", startedAt: "2026-09-14T14:50:00.000Z" }),
];

/**
 * O deploy (ADR 0031) rodando entra na gaveta; o que terminou, falhou ou foi interrompido sai dela.
 */
const deploys = [
  card({ id: "deploy-running", name: "Deploy braid 14/09/2026 11:00:00", kind: "deploy", status: "running", startedAt: "2026-09-14T14:00:00.000Z" }),
  card({ id: "deploy-completed", name: "Deploy braid 14/09/2026 10:00:00", kind: "deploy", status: "completed", startedAt: "2026-09-14T13:00:00.000Z" }),
  card({ id: "deploy-failed", name: "Deploy braid 14/09/2026 09:00:00", kind: "deploy", status: "failed", startedAt: "2026-09-14T12:00:00.000Z" }),
  card({ id: "deploy-interrupted", name: "Deploy braid 14/09/2026 08:00:00", kind: "deploy", status: "interrupted", startedAt: "2026-09-14T11:00:00.000Z" }),
];

/**
 * A conversa do assistente (tarefa `chat`, spec 135) é uma linha de agente como as outras: em andamento entra na gaveta,
 * terminada sai. As duas em andamento são conversas diferentes, rodando juntas.
 */
const chats = [
  card({ id: "chat-old", name: "E-mails da manhã", kind: "chat", status: "running", startedAt: "2026-09-14T14:20:00.000Z" }),
  card({ id: "chat-new", name: "Treinos da semana", kind: "chat", status: "queued", startedAt: "2026-09-14T14:45:00.000Z" }),
  card({ id: "chat-done", name: "Viagem de maio", kind: "chat", status: "completed", situation: "to_review", startedAt: "2026-09-14T14:30:00.000Z" }),
  card({ id: "run-mixed", name: "Resumir a semana", kind: "request", status: "starting", startedAt: "2026-09-14T14:10:00.000Z" }),
];

/** Uma conversa (ou outro pedido) da lista `GET /api/requests`: o que a gaveta lê para as conversas do `agents.db`. */
function conversation(input: Record<string, unknown> & { id: string; title: string }) {
  return requestSchema.parse({
    kind: "chat",
    route: "steps",
    status: "running",
    project: PERSONAL_PROJECT,
    createdAt: "2026-09-14T14:00:00.000Z",
    updatedAt: "2026-09-14T14:00:00.000Z",
    steps: [],
    entities: [],
    ...input,
  });
}

/**
 * Os pedidos da lista: duas conversas em andamento (uma na fila), a local, e o que a gaveta não mostra (a que terminou, a que
 * falhou, a que espera a pessoa, um pedido avulso e uma execução agendada). `chat-dup` também é um cartão de `tracked`.
 */
const requests = [
  conversation({ id: "conv-new", title: "Treinos da semana", status: "running", createdAt: "2026-09-14T14:55:00.000Z" }),
  conversation({ id: "conv-queued", title: "E-mails da manhã", status: "queued", createdAt: "2026-09-14T14:20:00.000Z" }),
  conversation({ id: "conv-local", title: "No Claude Code", status: "running", route: "local", createdAt: "2026-09-14T14:40:00.000Z" }),
  conversation({ id: "conv-done", title: "Viagem de maio", status: "completed", createdAt: "2026-09-14T14:30:00.000Z" }),
  conversation({ id: "conv-failed", title: "Deu erro", status: "failed", createdAt: "2026-09-14T14:35:00.000Z" }),
  conversation({ id: "conv-waiting", title: "Qual hotel prefere?", status: "waiting", createdAt: "2026-09-14T14:38:00.000Z" }),
  conversation({ id: "req-plain", title: "Buscar passagens", kind: "request", status: "running", createdAt: "2026-09-14T14:50:00.000Z" }),
  conversation({ id: "cron-run-1", title: "Backup diário", kind: "cron_run", status: "running", createdAt: "2026-09-14T14:31:00.000Z" }),
  conversation({ id: "chat-dup", title: "Conversa nas duas fontes", status: "running", createdAt: "2026-09-14T14:45:00.000Z" }),
];

/** O que `tracked` devolve junto: o mesmo id da conversa como cartão (a conversa que ainda é tarefa), uma execução e o que não conta. */
const trackedWithConversations = [
  card({ id: "chat-dup", name: "Conversa nas duas fontes (cartão)", kind: "chat", status: "running", startedAt: "2026-09-14T14:44:00.000Z" }),
  card({ id: "chat-legacy", name: "Conversa que só o cartão conhece", kind: "chat", status: "running", startedAt: "2026-09-14T14:10:00.000Z" }),
  card({ id: "run-task", name: "Resumir a semana", kind: "request", status: "starting", startedAt: "2026-09-14T14:42:00.000Z" }),
  card({ id: "deploy-1", name: "Deploy braid", kind: "deploy", status: "running", startedAt: "2026-09-14T14:05:00.000Z" }),
];

const MODES: ExecutionDrawerMode[] = ["one", "three", "all"];

export function executionFixtures(): Record<string, unknown> {
  return {
    "execution-list-mixed": mixed,
    "execution-list-finished": afterFinish,
    "execution-list-single": single,
    "execution-list-empty": [],
    "execution-list-saved": saved,
    "execution-list-chat": chats,
    "execution-list-deploy": deploys,
    /** A lista de pedidos (`GET /api/requests`) com as conversas, e o `tracked` que a acompanha. */
    "execution-requests-mixed": requests,
    "execution-requests-empty": [],
    "execution-list-with-conversations": trackedWithConversations,
    /** As regras da gaveta, calculadas pelas funções do web sobre as listas acima. */
    "execution-rules": {
      peek: EXECUTION_PEEK,
      cases: {
        mixed: { input: "execution-list-mixed", runs: executionRunsOf(mixed).map((item) => item.id) },
        finished: { input: "execution-list-finished", runs: executionRunsOf(afterFinish).map((item) => item.id) },
        single: { input: "execution-list-single", runs: executionRunsOf(single).map((item) => item.id) },
        empty: { input: "execution-list-empty", runs: executionRunsOf([]).map((item) => item.id) },
        saved: { input: "execution-list-saved", runs: executionRunsOf(saved).map((item) => item.id) },
        chat: { input: "execution-list-chat", runs: executionRunsOf(chats).map((item) => item.id) },
        deploy: { input: "execution-list-deploy", runs: executionRunsOf(deploys).map((item) => item.id) },
      },
      /** As duas fontes juntas (S22d): a conversa vem do pedido e abre a conversa; o cartão `chat` não conta; um id nas duas vira uma linha. */
      conversations: {
        cards: "execution-list-with-conversations",
        requests: "execution-requests-mixed",
        runs: executionRunsOf(trackedWithConversations, requests).map((item) => ({ id: item.id, name: item.name, target: item.target })),
        withoutRequests: executionRunsOf(trackedWithConversations, []).map((item) => ({ id: item.id, name: item.name, target: item.target })),
      },
      shown: [0, 1, 2, 3, 4, 5, 9].flatMap((total) => MODES.map((mode) => ({ mode, total, shown: shownRowCount(mode, total) }))),
      grows: MODES.flatMap((from) => MODES.map((to) => ({ from, to, grows: drawerGrows(from, to) }))),
    },
  };
}
