/**
 * Fixtures da gaveta de execução (S22d, S29a e S31b, spec 346): as respostas de `GET /api/requests` com as conversas, validadas
 * pelo schema do contrato, e as saídas das funções do web que decidem o que a gaveta mostra (`executionRunsOf(requests)`,
 * `shownRowCount`, `drawerGrows`). A gaveta só lê a lista de pedidos: nenhuma lista de tarefas acompanhadas entra nela.
 */
import { requestSchema } from "../../../packages/contracts/src/schemas";
import { drawerGrows, executionRunsOf, shownRowCount, EXECUTION_PEEK, type ExecutionDrawerMode } from "../../../apps/web/src/lib/tasks/execution-runs";
import { PERSONAL_PROJECT } from "./project";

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
 * falhou, a que espera a pessoa, um pedido avulso e uma execução agendada).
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

/** Cinco conversas em andamento, para as alturas de uma, três e todas as linhas da gaveta (a de três esconde duas). */
const five = [
  conversation({ id: "five-1", title: "Treinos da semana", status: "running", createdAt: "2026-09-14T14:58:00.000Z" }),
  conversation({ id: "five-2", title: "Resumir os e-mails da semana", status: "starting", createdAt: "2026-09-14T14:50:00.000Z" }),
  conversation({ id: "five-3", title: "Montar relatório", status: "queued", createdAt: "2026-09-14T14:40:00.000Z" }),
  conversation({ id: "five-4", title: "Buscar passagens", status: "preparing", createdAt: "2026-09-14T14:30:00.000Z" }),
  conversation({ id: "five-5", title: "Planejar a viagem", status: "running", createdAt: "2026-09-14T14:10:00.000Z" }),
];

/** Só uma conversa em andamento. */
const single = [conversation({ id: "conv-only", title: "Treinos da semana", status: "running", createdAt: "2026-09-14T14:58:00.000Z" })];

const MODES: ExecutionDrawerMode[] = ["one", "three", "all"];

export function executionFixtures(): Record<string, unknown> {
  return {
    /** A lista de pedidos (`GET /api/requests`) com as conversas, e as menores que os testes da gaveta usam. */
    "execution-requests-mixed": requests,
    "execution-requests-empty": [],
    "execution-requests-five": five,
    "execution-requests-single": single,
    /** As regras da gaveta, calculadas pelas funções do web sobre as listas acima. */
    "execution-rules": {
      peek: EXECUTION_PEEK,
      /** Só a lista de pedidos (S29a): a conversa em andamento vem do pedido e abre a conversa; o resto fica de fora. */
      conversations: {
        requests: "execution-requests-mixed",
        runs: executionRunsOf(requests).map((item) => ({ id: item.id, name: item.name })),
        empty: executionRunsOf([]).map((item) => item.id),
      },
      shown: [0, 1, 2, 3, 4, 5, 9].flatMap((total) => MODES.map((mode) => ({ mode, total, shown: shownRowCount(mode, total) }))),
      grows: MODES.flatMap((from) => MODES.map((to) => ({ from, to, grows: drawerGrows(from, to) }))),
    },
  };
}
