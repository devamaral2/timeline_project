import { AGENDAMENTO, API_PERSONALIZADA, RELATO_DE_DEPLOY, RELATO_DO_TURNO, REGRA, VIDEO, type Ids, type Meus } from "./dados";
import { MAQUINA_DA_ANA, MARCA } from "./mundo";

/**
 * A matriz de isolamento (#547): uma linha por rota do registro real do auth e da API. Cada caso diz o que se pede e o status
 * que cada credencial de outra pessoa recebe, na ordem de `CREDENCIAIS`:
 *
 *   nenhuma  sessao de outra  link de outra  chave de outra  token de outra  disp. transcricao  disp. deploy  disp. modelos  credencial do worker
 *
 * O pedido que leva um identificador e feito duas vezes, com o da Ana e com um que nao existe: as duas respostas tem de ser
 * iguais no status, no corpo e nos cabecalhos. A dona, com o mesmo pedido, tem de alcancar o recurso.
 */

export interface Pedido {
  caminho: string;
  corpo?: unknown;
}

export interface Caso {
  /** O que distingue o caso dos outros da mesma rota. */
  nome?: string;
  pede: (ids: Ids, meus: Meus) => Pedido;
  status: string;
  /** Quem e o dono do recurso neste pedido; a sessao da Ana quando ausente. */
  comoDono?: "sessao" | "transcricao" | "deploy" | "modelos";
  /** Cabecalhos a mais no pedido, de quem quer que seja. */
  cabecalhos?: Record<string, string>;
  /** Os status que o dono recebe. Sem isto, qualquer 2xx, 304 ou 409 (achou o recurso). */
  dono?: number[];
  /** Por que o dono nao tem como alcancar o recurso neste teste. */
  semControle?: string;
  /** A leitura que o link da agenda da dona alcanca, e o que ela nunca recebe. */
  linkDaDona?: { status: number; naoRecebe?: string[] };
}

export interface Linha {
  casos: Caso[];
  /** Por que um parametro do caminho desta rota nao nomeia o recurso de ninguem. */
  semDono?: string;
  /** O pedido acaba com a credencial de quem pede: a sessao usada e descartavel. */
  descartavel?: boolean;
}

export type Matriz = Record<string, Linha>;

const um = (status: string, pede: Caso["pede"], mais: Omit<Caso, "status" | "pede"> = {}): Caso => ({ status, pede, ...mais });
const linha = (...casos: Caso[]): Linha => ({ casos });
const em = (caminho: string, corpo?: unknown) => () => ({ caminho, corpo });

/** Os campos com nome de id que nao nomeiam o recurso de ninguem: de qualquer rota, ou de uma so (`METODO /rota campo`). */
export const SEM_DONO: Record<string, string> = {
  clientMessageId: "quem pede o inventa, para o reenvio",
  "answerTo.optionId": "a opcao e da pergunta de `answerTo.runId`, que tem caso",
  "data.items.id": "um item de dentro do artefato do caminho",
  "data.workouts.id": "um item de dentro do artefato do caminho",
  "data.workouts.sets.id": "um item de dentro do artefato do caminho",
  "artifacts.data.items.id": "um item de dentro do artefato de `artifacts.id`, que tem caso",
  "artifacts.data.workouts.id": "um item de dentro do artefato de `artifacts.id`, que tem caso",
  "artifacts.data.workouts.sets.id": "um item de dentro do artefato de `artifacts.id`, que tem caso",
  "sessions.id": "um item de dentro do relato",
  "sessions.steps.id": "um item de dentro do relato",
  "POST /api/ai/config/restore backupId": "a copia e de um arquivo da instalacao, e so o admin o alcanca",
  "PUT /api/ai/machines/:machineId models.id": "um item de dentro do relato do app, que o proprio app da maquina inventa (o catalogo dele)",
  "PUT /api/ai/machines/:machineId models.companyId": "o nome da marca de quem fez o modelo, o mesmo para qualquer pessoa",
  "POST /api/ai/machines/:machineId/turns id": "o UUID que quem pede inventa: a chave de idempotencia do envio e o id do turno",
  "POST /api/ai/machines/:machineId/turns modelId": "o id do modelo no catalogo do app, o mesmo para qualquer pessoa",
  "POST /api/ai/custom-providers models.id": "o nome do modelo no servico de fora, que a propria pessoa escreve",
  "PUT /api/ai/custom-providers/:id models.id": "o nome do modelo no servico de fora, que a propria pessoa escreve",
  "PUT /api/requests/local/:sessionId machineId": "so grava o id do computador na conversa de quem relata; a leitura o procura entre os computadores dele, entao o de outra pessoa nunca aparece",
  "PUT /api/local-models/:machineId models.id": "um item de dentro do relato do programa, como no do app",
  "PUT /api/local-models/:machineId models.companyId": "o nome da marca de quem fez o modelo, o mesmo para qualquer pessoa",
  "PUT /api/local-models/:machineId handledRequestId": "so um numero, contado dentro do proprio computador",
  "PUT /api/local-models/:machineId/sessions/:sessionId projectId": "o programa so escreve em conversa que ja existe, e o projeto dela nao muda (machine-turns-routes.integration.test.ts)",
  "PUT /api/ai/machines/:machineId handledRequestId": "so um numero: o do ultimo pedido que o app tratou, dentro da propria maquina da dona (contado por maquina)",
};

/** As rotas da API, pedidas pelo gateway. */
export const API: Matriz = {
  "GET /api/tasks": linha(
    um("401 200 200 200 200 401 401 401 401", em("/api/tasks"), { linkDaDona: { status: 200 } }),
    um("401 200 200 200 200 401 401 401 401", (ids) => ({ caminho: `/api/tasks?projectId=${ids.projeto}` })),
  ),
  "GET /api/tasks/tracked": linha(um("401 200 200 200 200 401 401 401 401", em("/api/tasks/tracked")), um("401 200 200 200 200 401 401 401 401", (ids) => ({ caminho: `/api/tasks/tracked?projectId=${ids.projeto}` }))),
  "GET /api/tasks/:taskId": linha(um("401 404 404 404 404 401 401 401 401", (ids) => ({ caminho: `/api/tasks/${ids.tarefa}` }), { linkDaDona: { status: 200 } })),
  "POST /api/tasks": linha(
    um("401 201 403 201 201 401 401 401 401", em("/api/tasks", { name: "do bruno" })),
    um("401 404 403 404 404 401 401 401 401", (ids) => ({ caminho: "/api/tasks", corpo: { name: "do bruno", projectId: ids.projeto } })),
    um("401 404 403 404 404 401 401 401 401", (ids) => ({ caminho: "/api/tasks", corpo: { name: "do bruno", parentTaskId: ids.tarefa } })),
    um("401 404 403 404 404 401 401 401 401", (ids) => ({ caminho: "/api/tasks", corpo: { name: "do bruno", subtaskIds: [ids.tarefa] } })),
    um("401 404 403 404 404 401 401 401 401", (ids) => ({ caminho: "/api/tasks", corpo: { name: "do bruno", artifactIds: [ids.artefato] } })),
    um("401 404 403 404 404 401 401 401 401", (ids) => ({ caminho: "/api/tasks", corpo: { name: "do bruno", artifacts: [{ copyOf: ids.alimento }] } })),
    um("401 404 403 404 404 401 401 401 401", (ids) => ({ caminho: "/api/tasks", corpo: { name: "do bruno", artifacts: [{ name: "n", data: { body: "x" }, projectId: ids.projeto }] } })),
  ),
  "PATCH /api/tasks/:taskId": linha(
    um("401 404 403 404 404 401 401 401 401", (ids) => ({ caminho: `/api/tasks/${ids.tarefa}`, corpo: { taskId: ids.tarefa, expectedRevision: 1, name: "outro" } })),
    um("401 404 403 404 404 401 401 401 401", (ids, meus) => ({ caminho: `/api/tasks/${meus.tarefa}`, corpo: { taskId: meus.tarefa, expectedRevision: 1, projectId: ids.projeto } })),
    um("401 404 403 404 404 401 401 401 401", (ids, meus) => ({ caminho: `/api/tasks/${meus.tarefa}`, corpo: { taskId: meus.tarefa, expectedRevision: 1, parentTaskId: ids.tarefa } })),
    um("401 404 403 404 404 401 401 401 401", (ids, meus) => ({ caminho: `/api/tasks/${meus.tarefa}`, corpo: { taskId: meus.tarefa, expectedRevision: 1, subtaskIds: [ids.tarefa] } })),
    um("401 404 403 404 404 401 401 401 401", (ids, meus) => ({ caminho: `/api/tasks/${meus.tarefa}`, corpo: { taskId: meus.tarefa, expectedRevision: 1, artifacts: [{ id: ids.artefato }] } })),
    um("401 404 403 404 404 401 401 401 401", (ids, meus) => ({ caminho: `/api/tasks/${meus.tarefa}`, corpo: { taskId: meus.tarefa, expectedRevision: 1, artifacts: [{ copyOf: ids.alimento }] } })),
  ),
  "DELETE /api/tasks/:taskId": linha(um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/tasks/${ids.tarefa}` }))),
  "POST /api/tasks/daily-reading": linha(um("401 200 403 403 403 401 401 401 401", em("/api/tasks/daily-reading", { url: "https://example.com/a", title: "do bruno", markdown: "texto" }))),
  "POST /api/tasks/daily-reading/whatsapp-summary": linha(um("401 200 403 200 200 401 401 401 401", em("/api/tasks/daily-reading/whatsapp-summary", { title: "do bruno", markdown: "texto" }))),
  "POST /api/tasks/sleep-night": linha(um("401 200 403 200 200 401 401 401 401", em("/api/tasks/sleep-night", { date: "2026-07-02", trackedSleepTime: 400, score: 80 }))),
  "POST /api/tasks/workout": linha(um("401 200 403 200 200 401 401 401 401", em("/api/tasks/workout", { type: "free_training", startedAt: "2026-07-02T10:00:00-03:00", durationSeconds: 600 }))),
  "POST /api/tasks/transcription-requests": linha(um("401 200 403 403 403 401 401 401 401", em("/api/tasks/transcription-requests", { url: VIDEO }))),

  "GET /api/artifacts": linha(
    um("401 200 200 200 200 401 401 401 401", em("/api/artifacts"), { linkDaDona: { status: 200, naoRecebe: ['"route"'] } }),
    um("401 200 200 200 200 401 401 401 401", (ids) => ({ caminho: `/api/artifacts?projectId=${ids.projeto}` })),
    um("401 200 200 200 200 401 401 401 401", (ids) => ({ caminho: `/api/artifacts?taskId=${ids.tarefa}` })),
  ),
  "GET /api/artifacts/:artifactId": linha(
    um("401 404 404 404 404 401 401 401 401", (ids) => ({ caminho: `/api/artifacts/${ids.artefato}` }), { linkDaDona: { status: 200 } }),
    um("401 404 404 404 404 401 401 401 401", (ids) => ({ caminho: `/api/artifacts/${ids.treino}` }), { nome: "treino", linkDaDona: { status: 200, naoRecebe: ['"route"'] } }),
    // Quem revalida com `If-None-Match` nao descobre o que e de outra pessoa; a dona recebe o artefato (ou um 304).
    um("401 404 404 404 404 401 401 401 401", (ids) => ({ caminho: `/api/artifacts/${ids.artefato}` }), { nome: "revalidacao", cabecalhos: { "if-none-match": "*" } }),
  ),
  "POST /api/artifacts": linha(
    um("401 201 403 201 201 401 401 401 401", em("/api/artifacts", { data: { body: "do bruno" } })),
    um("401 404 403 404 404 401 401 401 401", (ids) => ({ caminho: "/api/artifacts", corpo: { data: { body: "do bruno" }, projectId: ids.projeto } })),
    um("401 404 403 404 404 401 401 401 401", (ids) => ({ caminho: "/api/artifacts", corpo: { data: { body: "do bruno" }, taskIds: [ids.tarefa] } })),
  ),
  "PATCH /api/artifacts/:artifactId": linha(
    um("401 404 403 404 404 401 401 401 401", (ids) => ({ caminho: `/api/artifacts/${ids.artefato}`, corpo: { expectedRevision: 1, name: "outro" } })),
    // A revisao errada nao muda a resposta: a dona e conferida antes dela.
    um("401 404 403 404 404 401 401 401 401", (ids) => ({ caminho: `/api/artifacts/${ids.artefato}`, corpo: { expectedRevision: 99, name: "outro" } }), { nome: "revisao errada" }),
    um("401 404 403 404 404 401 401 401 401", (ids, meus) => ({ caminho: `/api/artifacts/${meus.artefato}`, corpo: { expectedRevision: 1, projectId: ids.projeto } })),
    um("401 404 403 404 404 401 401 401 401", (ids, meus) => ({ caminho: `/api/artifacts/${meus.artefato}`, corpo: { expectedRevision: 1, taskIds: [ids.tarefa] } })),
  ),
  "DELETE /api/artifacts/:artifactId": linha(um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/artifacts/${ids.artefato}` }))),
  "PUT /api/artifacts/:artifactId/bookmark": linha(um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/artifacts/${ids.artefato}/bookmark`, corpo: { bookmarked: true } }))),

  "GET /api/recurrences": linha(um("401 200 403 200 200 401 401 401 401", em("/api/recurrences"))),
  "GET /api/recurrences/:recurrenceId": linha(um("401 404 403 404 404 401 401 401 401", (ids) => ({ caminho: `/api/recurrences/${ids.recorrencia}` }))),
  "POST /api/recurrences": linha(
    um("401 201 403 201 201 401 401 401 401", em("/api/recurrences", { ...REGRA, template: { name: "do bruno" } })),
    um("401 404 403 404 404 401 401 401 401", (ids) => ({ caminho: "/api/recurrences", corpo: { ...REGRA, template: { name: "do bruno", projectId: ids.projeto } } })),
    um("401 404 403 404 404 401 401 401 401", (ids) => ({ caminho: "/api/recurrences", corpo: { ...REGRA, template: { name: "do bruno", parentTaskId: ids.tarefa } } })),
    um("401 404 403 404 404 401 401 401 401", (ids) => ({ caminho: "/api/recurrences", corpo: { ...REGRA, template: { name: "do bruno", artifactIds: [ids.artefato] } } })),
    um("401 404 403 404 404 401 401 401 401", (ids) => ({ caminho: "/api/recurrences", corpo: { ...REGRA, template: { name: "do bruno", artifacts: [{ copyOf: ids.alimento }] } } })),
    um("401 404 403 404 404 401 401 401 401", (ids) => ({ caminho: "/api/recurrences", corpo: { ...REGRA, template: { name: "do bruno", artifacts: [{ name: "n", data: { body: "x" }, projectId: ids.projeto }] } } })),
  ),
  "PATCH /api/recurrences/:recurrenceId": linha(
    um("401 404 403 404 404 401 401 401 401", (ids) => ({ caminho: `/api/recurrences/${ids.recorrencia}`, corpo: { recurrenceId: ids.recorrencia, expectedRevision: 1, interval: 2 } })),
    um("401 404 403 404 404 401 401 401 401", (ids) => ({ caminho: `/api/recurrences/${ids.recorrencia}`, corpo: { recurrenceId: ids.recorrencia, expectedRevision: 99, interval: 2 } }), { nome: "revisao errada" }),
    um("401 404 403 404 404 401 401 401 401", (ids, meus) => ({ caminho: `/api/recurrences/${meus.recorrencia}`, corpo: { recurrenceId: meus.recorrencia, expectedRevision: 1, template: { name: "do bruno", projectId: ids.projeto } } })),
    um("401 404 403 404 404 401 401 401 401", (ids, meus) => ({ caminho: `/api/recurrences/${meus.recorrencia}`, corpo: { recurrenceId: meus.recorrencia, expectedRevision: 1, template: { name: "do bruno", artifactIds: [ids.artefato] } } })),
    um("401 404 403 404 404 401 401 401 401", (ids, meus) => ({ caminho: `/api/recurrences/${meus.recorrencia}`, corpo: { recurrenceId: meus.recorrencia, expectedRevision: 1, template: { name: "do bruno", parentTaskId: ids.tarefa } } })),
    um("401 404 403 404 404 401 401 401 401", (ids, meus) => ({ caminho: `/api/recurrences/${meus.recorrencia}`, corpo: { recurrenceId: meus.recorrencia, expectedRevision: 1, template: { name: "do bruno", artifacts: [{ copyOf: ids.alimento }] } } })),
    um("401 404 403 404 404 401 401 401 401", (ids, meus) => ({ caminho: `/api/recurrences/${meus.recorrencia}`, corpo: { recurrenceId: meus.recorrencia, expectedRevision: 1, template: { name: "do bruno", artifacts: [{ name: "n", data: { body: "x" }, projectId: ids.projeto }] } } })),
  ),
  "DELETE /api/recurrences/:recurrenceId": linha(um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/recurrences/${ids.recorrencia}` }))),

  "GET /api/projects": linha(um("401 200 403 200 200 401 401 401 401", em("/api/projects"))),
  "GET /api/projects/mark-catalog": linha(um("401 200 200 403 403 401 401 401 401", em("/api/projects/mark-catalog"))),
  "GET /api/projects/:projectId": linha(um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/projects/${ids.projeto}` }))),
  "POST /api/projects": linha(um("401 201 403 409 409 401 401 401 401", em("/api/projects", { name: "novo do bruno" }))),
  "PATCH /api/projects/:projectId": linha(um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/projects/${ids.projeto}`, corpo: { description: "outra" } }))),
  "GET /api/tags": linha(um("401 200 403 403 403 401 401 401 401", em("/api/tags?query=marca"))),
  "GET /api/places": linha(um("401 200 403 200 200 401 401 401 401", em("/api/places?query=a"))),

  "POST /api/agent/changes": linha(
    um("401 404 403 404 404 401 401 401 401", (ids) => ({ caminho: "/api/agent/changes", corpo: { taskEdits: [{ id: ids.tarefa, name: "outro" }] } })),
    um("401 404 403 404 404 401 401 401 401", (ids) => ({ caminho: "/api/agent/changes", corpo: { artifactEdits: [{ id: ids.artefato, name: "outro" }] } })),
    um("401 404 403 404 404 401 401 401 401", (ids) => ({ caminho: "/api/agent/changes", corpo: { seriesEdits: [{ id: ids.recorrencia, interval: 2 }] } })),
    um("401 404 403 404 404 401 401 401 401", (ids) => ({ caminho: "/api/agent/changes", corpo: { tasks: [{ name: "do bruno", projectId: ids.projeto }] } })),
    um("401 404 403 404 404 401 401 401 401", (ids) => ({ caminho: "/api/agent/changes", corpo: { notes: [{ name: "do bruno", content: "x", taskId: ids.tarefa }] } })),
    um("401 404 403 404 404 401 401 401 401", (ids) => ({ caminho: "/api/agent/changes", corpo: { projectId: ids.projeto, tasks: [{ name: "do bruno" }] } })),
  ),

  "GET /api/agent-runs": linha(um("401 200 403 403 403 401 401 401 401", em("/api/agent-runs")), um("401 200 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/agent-runs?projectId=${ids.projeto}` }))),
  "POST /api/agent-runs": linha(
    um("401 201 403 403 403 401 401 401 401", em("/api/agent-runs", { prompt: "do bruno" })),
    um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: "/api/agent-runs", corpo: { prompt: "do bruno", projectId: ids.projeto } })),
    um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: "/api/agent-runs", corpo: { prompt: "do bruno", conversationId: ids.pedido } })),
    um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: "/api/agent-runs", corpo: { prompt: "do bruno", threadId: ids.thread } })),
  ),
  "GET /api/agent-runs/:runId": linha(um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/agent-runs/${ids.execucao}` }))),
  "GET /api/agent-runs/:runId/updates": linha(um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/agent-runs/${ids.execucao}/updates` }))),
  "GET /api/agent-runs/:runId/stream": linha(um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/agent-runs/${ids.execucao}/stream` }))),
  "GET /api/agent-runs/:runId/deploy": linha(um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/agent-runs/${ids.deploy}/deploy` }))),
  "GET /api/agent-runs/:runId/deploy/steps/:stepId/log": linha(um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/agent-runs/${ids.deploy}/deploy/steps/unit/log` }))),
  "POST /api/agent-runs/:runId/cancel": linha(um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/agent-runs/${ids.execucao}/cancel` }))),
  "PUT /api/agent-runs/:runId/situation": linha(um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/agent-runs/${ids.execucao}/situation`, corpo: { situation: "reviewed" } }))),

  "GET /api/threads": linha(um("401 200 403 403 403 401 401 401 401", em("/api/threads")), um("401 200 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/threads?projectId=${ids.projeto}` }))),
  "GET /api/threads/:threadId": linha(um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/threads/${ids.thread}` }))),
  "PUT /api/threads/:threadId/situation": linha(um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/threads/${ids.thread}/situation`, corpo: { situation: "reserved" } }))),

  "GET /api/requests": linha(um("401 200 403 403 403 401 401 401 401", em("/api/requests"))),
  "GET /api/requests/:requestId": linha(um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/requests/${ids.pedido}` }))),
  "POST /api/requests": linha(
    um("401 202 403 403 403 401 401 401 401", (_, meus) => ({ caminho: "/api/requests", corpo: { userId: meus.userId, text: "do bruno" } })),
    um("401 404 403 403 403 401 401 401 401", (ids, meus) => ({ caminho: "/api/requests", corpo: { userId: meus.userId, text: "do bruno", sessionId: ids.pedido } })),
    um("401 404 403 403 403 401 401 401 401", (ids, meus) => ({ caminho: "/api/requests", corpo: { userId: meus.userId, text: "do bruno", projectId: ids.projeto } })),
    um("401 202 403 403 403 401 401 401 401", (ids, meus) => ({ caminho: "/api/requests", corpo: { userId: meus.userId, text: "do bruno", context: { screen: "task", entityType: "task", entityId: ids.tarefa } } }), { nome: "contexto" }),
    um("401 403 403 403 403 401 401 401 401", (ids) => ({ caminho: "/api/requests", corpo: { userId: ids.pessoa, text: "do bruno" } }), { nome: "em nome de outra pessoa" }),
    // A opcao tocada de uma pergunta do Roteador (spec #509), a partir de uma conversa de quem pede.
    um("401 404 403 403 403 401 401 401 401", (ids, meus) => ({ caminho: "/api/requests", corpo: { userId: meus.userId, text: "do bruno", sessionId: meus.pedido, answerTo: { runId: ids.pergunta, optionId: "1" } } }), {
      nome: "opcao de uma pergunta", dono: [202],
    }),
  ),
  "POST /api/requests/edit": linha(
    um("401 202 403 403 403 401 401 401 401", (ids, meus) => ({ caminho: "/api/requests/edit", corpo: { userId: meus.userId, text: "mude", entityType: "task", entityId: ids.tarefa } })),
    um("401 202 403 403 403 401 401 401 401", (ids, meus) => ({ caminho: "/api/requests/edit", corpo: { userId: meus.userId, text: "mude", entityType: "artifact", entityId: ids.artefato } })),
    um("401 403 403 403 403 401 401 401 401", (ids, meus) => ({ caminho: "/api/requests/edit", corpo: { userId: ids.pessoa, text: "mude", entityType: "task", entityId: meus.tarefa } }), { nome: "em nome de outra pessoa" }),
  ),
  "POST /api/requests/model": linha(
    um("401 404 403 403 403 401 401 401 401", (ids, meus) => ({ caminho: "/api/requests/model", corpo: { userId: meus.userId, text: "oi", sessionId: ids.pedido, projectId: meus.projeto, clientMessageId: "mensagem-1", model: { provider: "openrouter", model: "nenhum", effort: "low" } } }), { nome: "conversa" }),
    um("401 404 403 403 403 401 401 401 401", (ids, meus) => ({ caminho: "/api/requests/model", corpo: { userId: meus.userId, text: "oi", projectId: ids.projeto, clientMessageId: "mensagem-2", model: { provider: "openrouter", model: "nenhum", effort: "low" } } }), { nome: "projeto" }),
    um("401 403 403 403 403 401 401 401 401", (ids) => ({ caminho: "/api/requests/model", corpo: { userId: ids.pessoa, text: "oi", clientMessageId: "mensagem-3", model: { provider: "openrouter", model: "nenhum", effort: "low" } } }), { nome: "em nome de outra pessoa" }),
  ),
  "POST /api/requests/voice": linha(um("401 202 403 403 403 401 401 401 401", em("/api/requests/voice", { transcript: "do bruno" }))),
  "GET /api/requests/model/options": linha(um("401 404 403 403 403 401 401 401 401", em("/api/requests/model/options"))),
  "GET /api/requests/model/claude-code/commands": linha(um("401 404 403 403 403 401 401 401 401", em("/api/requests/model/claude-code/commands"))),
  "GET /api/requests/commands": linha(um("401 200 403 403 403 401 401 401 401", em("/api/requests/commands"))),
  "POST /api/requests/:requestId/cancel": linha(um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/requests/${ids.pedido}/cancel` }))),
  "PUT /api/requests/:requestId/project": linha(
    um("401 404 403 404 404 401 401 401 401", (ids) => ({ caminho: `/api/requests/${ids.pedido}/project`, corpo: { project: "Geral" } })),
    um("401 200 403 200 200 401 401 401 401", (ids, meus) => ({ caminho: `/api/requests/${meus.pedido}/project`, corpo: { project: ids.projeto } })),
  ),
  "PUT /api/requests/:requestId/skip-review": linha(um("401 404 403 404 404 401 401 401 401", (ids) => ({ caminho: `/api/requests/${ids.pedido}/skip-review`, corpo: { skipReview: true } }))),
  "PUT /api/requests/local/:sessionId": linha(
    um("401 200 403 403 403 401 401 401 401", (ids, meus) => ({ caminho: `/api/requests/local/${ids.sessaoLocal}`, corpo: { program: "claude", projectId: meus.projeto, turns: [{ id: `turno-${ids.sessaoLocal}`, message: "do bruno", status: "completed" }] } })),
    um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: "/api/requests/local/sessao-do-bruno", corpo: { program: "claude", projectId: ids.projeto, turns: [{ id: "turno-do-bruno", message: "do bruno", status: "completed" }] } })),
  ),

  "GET /api/requests/scheduled": linha(um("401 200 403 403 403 401 401 401 401", em("/api/requests/scheduled"))),
  "POST /api/requests/scheduled": linha(
    um("401 201 403 201 201 401 401 401 401", em("/api/requests/scheduled", { name: "do bruno", description: "do bruno", schedule: AGENDAMENTO })),
    um("401 404 403 404 404 401 401 401 401", (ids) => ({ caminho: "/api/requests/scheduled", corpo: { name: "do bruno", description: "do bruno", schedule: AGENDAMENTO, projectId: ids.projeto } })),
  ),
  "GET /api/requests/scheduled/:taskId": linha(um("401 404 403 404 404 401 401 401 401", (ids) => ({ caminho: `/api/requests/scheduled/${ids.agendada}` }))),
  "PUT /api/requests/scheduled/:taskId": linha(um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/requests/scheduled/${ids.agendada}`, corpo: { schedule: AGENDAMENTO } })),
    um("401 404 403 403 403 401 401 401 401", (ids, meus) => ({ caminho: `/api/requests/scheduled/${meus.agendada}`, corpo: { name: "do bruno", description: "do bruno", schedule: AGENDAMENTO, projectId: ids.projeto } }))),
  "POST /api/requests/scheduled/:taskId/activation": linha(um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/requests/scheduled/${ids.agendada}/activation` }))),
  "POST /api/requests/scheduled/:taskId/runs": linha(um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/requests/scheduled/${ids.agendada}/runs` }))),
  "DELETE /api/requests/scheduled/:taskId": linha(um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/requests/scheduled/${ids.agendada}` }))),

  "GET /api/external-writes": linha(
    um("401 200 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/external-writes?runId=${ids.execucao}` })),
    um("401 200 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/external-writes?threadId=${ids.thread}` })),
    um("401 200 403 403 403 401 401 401 401", em("/api/external-writes?pending=true")),
  ),
  "POST /api/external-writes/:requestId/approval": linha(um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/external-writes/${ids.pedidoDeEscrita}/approval` }))),
  "POST /api/external-writes/:requestId/rejection": linha(um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/external-writes/${ids.pedidoDeEscrita}/rejection` }))),
  "POST /api/external-writes/:requestId/permission": linha(um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/external-writes/${ids.pedidoDeEscrita}/permission`, corpo: { confirmed: true } }))),

  // O log antes do relato: quem pede ainda nao tem execucao propria com o id da dona.
  "PUT /api/deploy-report/runs/:runId/steps/:stepId/log": linha(um("401 401 401 403 401 403 404 403 401", (ids) => ({ caminho: `/api/deploy-report/runs/${ids.relatoDeDeploy}/steps/unit/log`, corpo: { offset: 3, bytes: 3, text: "ok\n" } }), { comoDono: "deploy" })),
  "PUT /api/deploy-report/runs/:runId": linha(um("401 401 401 403 401 403 200 403 401", (ids) => ({ caminho: `/api/deploy-report/runs/${ids.relatoDeDeploy}`, corpo: RELATO_DE_DEPLOY("do bruno") }), { comoDono: "deploy" })),
  "POST /api/transcription-worker/next": linha(um("401 401 401 403 401 204 403 403 401", em("/api/transcription-worker/next"), { comoDono: "transcricao" })),
  "POST /api/transcription-worker/lease": linha(um("401 401 401 403 401 409 403 403 401", (ids) => ({ caminho: "/api/transcription-worker/lease", corpo: { requestId: ids.transcricao, leaseToken: ids.arrendamento, stage: "download", percent: 10 } }), { comoDono: "transcricao", dono: [200] })),
  "POST /api/transcription-worker/deliver": linha(um("401 401 401 403 401 409 403 403 401", (ids) => ({ caminho: "/api/transcription-worker/deliver", corpo: { requestId: ids.transcricao, leaseToken: ids.arrendamento, outcome: "failed", code: "failed" } }), { comoDono: "transcricao", dono: [200] })),

  "GET /api/ai/config": linha(um("401 403 403 403 403 401 401 401 401", em("/api/ai/config"))),
  "GET /api/ai/config/file": linha(um("401 403 403 403 403 401 401 401 401", em("/api/ai/config/file?path=skills/a/SKILL.md"))),
  "GET /api/ai/config/backups": linha(um("401 403 403 403 403 401 401 401 401", em("/api/ai/config/backups?path=skills/a/SKILL.md"))),
  "POST /api/ai/config/edit-request": linha(um("401 403 403 403 403 401 401 401 401", em("/api/ai/config/edit-request", { path: "skills/a/SKILL.md", request: "mude", clientMessageId: "pedido-1" }))),
  "POST /api/ai/config/restore": linha(um("401 403 403 403 403 401 401 401 401", em("/api/ai/config/restore", { path: "skills/a/SKILL.md", backupId: "nenhum" }))),
  "GET /api/ai/providers": linha(um("401 200 403 403 403 401 401 401 401", em("/api/ai/providers"))),
  // As APIs personalizadas (ADR 0098): a sessao de cada pessoa cria a propria, e a da Ana nao existe para o Bruno.
  "POST /api/ai/custom-providers": linha(um("401 201 403 403 403 401 401 401 401", em("/api/ai/custom-providers", API_PERSONALIZADA("do bruno")))),
  "PUT /api/ai/custom-providers/:id": linha(um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/ai/custom-providers/${ids.apiPersonalizada}`, corpo: { name: "outra", api: "openai-completions", models: [{ id: "m" }] } }))),
  "DELETE /api/ai/custom-providers/:id": linha(um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/ai/custom-providers/${ids.apiPersonalizada}` }))),
  "GET /api/ai/free-usage": linha(um("401 200 403 403 403 401 401 401 401", em("/api/ai/free-usage"))),
  "GET /api/ai/default-model": linha(um("401 200 403 403 403 401 401 401 401", em("/api/ai/default-model"))),
  "PUT /api/ai/default-model": linha(um("401 503 403 403 403 401 401 401 401", em("/api/ai/default-model", { provider: "openrouter", model: "nenhum", effort: "low" }))),
  "GET /api/ai/router-model": linha(um("401 200 403 403 403 401 401 401 401", em("/api/ai/router-model"))),
  "PUT /api/ai/router-model": linha(um("401 503 403 403 403 401 401 401 401", em("/api/ai/router-model", { provider: "openrouter", model: "nenhum" }))),
  "DELETE /api/ai/router-model": linha(um("401 200 403 403 403 401 401 401 401", em("/api/ai/router-model"))),
  "GET /api/ai/vault": linha(um("401 200 403 403 403 401 401 401 401", em("/api/ai/vault"))),
  "PUT /api/ai/vault/:name": { semDono: "o nome e o do provedor, e a chave e a de quem pede", casos: [um("401 503 403 403 403 401 401 401 401", em("/api/ai/vault/openrouter", { value: "sk-or-teste-0000000000" }))] },
  "DELETE /api/ai/vault/:name": { semDono: "o nome e o do provedor, e a chave e a de quem pede", casos: [um("401 204 403 403 403 401 401 401 401", em("/api/ai/vault/openrouter"))] },
  // Os repositorios em que o agente trabalha sozinho (spec #569): so a sessao da pessoa os le, escolhe e remove.
  "GET /api/ai/repositories": linha(um("401 200 403 403 403 401 401 401 401", em("/api/ai/repositories"))),
  "PUT /api/ai/repositories/:owner/:repo": { semDono: "o caminho e um repositorio do GitHub, e a escolha e de quem pede", casos: [um("401 200 403 403 403 401 401 401 401", em("/api/ai/repositories/bruno/app", { confirmed: true }))] },
  // O Bruno pede o que a Ana escolheu: sai so o dele (que nao ha), e o dela fica.
  "DELETE /api/ai/repositories/:owner/:repo": { semDono: "o caminho e um repositorio do GitHub, e a escolha e de quem pede", casos: [um("401 204 403 403 403 401 401 401 401", em(`/api/ai/repositories/ana/${MARCA}`))] },
  // As permissoes do "sempre permitir": a lista e a de quem pede, e o Bruno nao tira a linha da Ana.
  "GET /api/ai/permissions": linha(um("401 200 403 403 403 401 401 401 401", em("/api/ai/permissions"))),
  "DELETE /api/ai/permissions/:service/:operation/:owner/:repo": { semDono: "o caminho e uma operacao num repositorio do GitHub, e a permissao e de quem pede", casos: [um("401 204 403 403 403 401 401 401 401", em("/api/ai/permissions/github/issue.create/ana/app"))] },
  "GET /api/ai/connections": linha(um("401 200 403 403 403 401 401 401 401", em("/api/ai/connections"))),
  "POST /api/ai/connections": linha(um("401 409 403 403 403 401 401 401 401", em("/api/ai/connections", { toolkit: "gmail" }))),
  "DELETE /api/ai/connections/:connectionId": linha(um("401 409 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/ai/connections/${ids.conexao}` }), { semControle: "nao ha Composio no teste" })),
  "GET /api/ai/connections/toolkits": linha(um("401 409 403 403 403 401 401 401 401", em("/api/ai/connections/toolkits"))),
  "GET /api/ai/connections/toolkits/:slug": { semDono: "o catalogo de servicos e o mesmo para todos", casos: [um("401 409 403 403 403 401 401 401 401", em("/api/ai/connections/toolkits/gmail"))] },
  "POST /api/ai/connections/toolkits/:slug/guide/refresh": { semDono: "o catalogo de servicos e o mesmo para todos", casos: [um("401 409 403 403 403 401 401 401 401", em("/api/ai/connections/toolkits/gmail/guide/refresh"))] },
  // Os agentes da pessoa (spec #509): so a sessao dela os le e escreve.
  "GET /api/ai/agents": linha(um("401 200 403 403 403 401 401 401 401", em("/api/ai/agents"))),
  "POST /api/ai/agents": linha(um("401 201 403 403 403 401 401 401 401", em("/api/ai/agents", { name: "do bruno", icon: "bot", when: "do bruno" }))),
  "PATCH /api/ai/agents/:agentId": linha(um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/ai/agents/${ids.agente}`, corpo: { when: "outra" } }))),
  "DELETE /api/ai/agents/:agentId": linha(um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/ai/agents/${ids.agente}` }))),
  // As skills que a pessoa instala (ADR 0097): so a sessao dela. O endereco recusado responde antes de qualquer pedido ao GitHub.
  "GET /api/ai/skills/available": linha(um("401 400 403 403 403 401 401 401 401", em("/api/ai/skills/available?source=invalido"))),
  "POST /api/ai/skills": linha(um("401 400 403 403 403 401 401 401 401", em("/api/ai/skills", { source: "invalido", commit: "a".repeat(40), path: "" }))),
  "DELETE /api/ai/skills/:skillId": linha(um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/ai/skills/${ids.skill}` }))),
  // Os computadores da pessoa (spec #501): so a sessao dela os le, relata e remove; o id e dela, e o mesmo id em outra pessoa e outra linha.
  "GET /api/ai/machines": linha(um("401 200 403 403 403 401 401 401 401", em("/api/ai/machines"))),
  // O pedido de longe vem antes do DELETE e do PUT, que tiram ou trocam a maquina e os modelos dela. O do Bruno e 404: a maquina e da Ana.
  "PUT /api/ai/machines/:machineId/models/:modelId/request": linha(
    um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/ai/machines/${ids.maquina}/models/modelo-da-ana/request`, corpo: { action: "download" } })),
    um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/ai/machines/${ids.maquina}/models/modelo-da-ana/request`, corpo: { action: "stop" } }), { nome: "parar" }),
    um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/ai/machines/${ids.maquina}/models/bonsai-2-4b/request`, corpo: { action: "delete" } }), { nome: "apagar" }),
  ),
  // O turno pedido de longe, a ordem do app e o aceite vem antes do PUT: o do Bruno cria o computador dele com o mesmo id, e depois disso o
  // `404` por computador que nao e dele deixaria de ser o mesmo. O dele, `meus.maquina`, tem o modelo pronto: e de onde ele pede o que e da Ana por um campo.
  "POST /api/ai/machines/:machineId/turns": linha(
    um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/ai/machines/${ids.maquina}/turns`, corpo: { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", modelId: "bonsai-2-4b", message: "do bruno" } })),
    um("401 404 403 403 403 401 401 401 401", (ids, meus) => ({ caminho: `/api/ai/machines/${meus.maquina}/turns`, corpo: { id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", modelId: "bonsai-2-4b", message: "do bruno", sessionId: ids.conversaDoComputador } }), { dono: [409] }),
    um("401 404 403 403 403 401 401 401 401", (ids, meus) => ({ caminho: `/api/ai/machines/${meus.maquina}/turns`, corpo: { id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", modelId: "bonsai-2-4b", message: "do bruno", projectId: ids.projeto } })),
  ),
  "GET /api/ai/machines/:machineId/orders": linha(um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/ai/machines/${ids.maquina}/orders` }))),
  // Aceitar nao diz se o computador existe: a ordem que nao e do computador e da pessoa que pede responde igual a que nao existe (`unknown`).
  "POST /api/ai/machines/:machineId/orders/:orderId/accept": linha(
    um("401 200 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/ai/machines/${ids.maquina}/orders/${ids.ordem}/accept` })),
  ),
  // O DELETE vem antes do PUT: o PUT do Bruno cria o computador dele com o mesmo id (outra linha, a da Ana fica), e depois disso o DELETE dele acharia o dele.
  "DELETE /api/ai/machines/:machineId": linha(um("401 404 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/ai/machines/${ids.maquina}` }))),
  "PUT /api/ai/machines/:machineId": linha(
    um("401 200 403 403 403 401 401 401 401", (ids) => ({ caminho: `/api/ai/machines/${ids.maquina}`, corpo: { name: "do-bruno", os: "linux", appVersion: "0.1.0", programs: [], models: [], handledRequestId: 0 } })),
  ),
  // A busca no Ollama e igual para todos, e so com sessao. O pedido invalido responde antes de qualquer ida a internet.
  "GET /api/ai/ollama-models": linha(um("401 400 403 403 403 401 401 401 401", em("/api/ai/ollama-models?q=a"))),
  "GET /api/ai/ollama-models/tags": linha(um("401 400 403 403 403 401 401 401 401", em("/api/ai/ollama-models/tags?name=.invalido"))),
  // O programa dos modelos (ADR 0100): so a chave dele, e so nos caminhos do computador a que ela e presa. A do Bruno nao abre o da Ana
  // nem um que nao existe; no dele (`meus.maquina`) ela vale, e nem assim alcanca a ordem ou a conversa da Ana.
  "GET /api/local-models/:machineId/orders": linha(
    um("401 401 401 403 401 403 403 403 401", (ids) => ({ caminho: `/api/local-models/${ids.maquina}/orders` }), { comoDono: "modelos" }),
    um("401 401 401 403 401 403 403 200 401", (_, meus) => ({ caminho: `/api/local-models/${meus.maquina}/orders` }), { nome: "o proprio" }),
  ),
  "POST /api/local-models/:machineId/orders/:orderId/accept": linha(
    um("401 401 401 403 401 403 403 403 401", (ids) => ({ caminho: `/api/local-models/${ids.maquina}/orders/${ids.ordem}/accept` }), { comoDono: "modelos" }),
    um("401 401 401 403 401 403 403 200 401", (ids, meus) => ({ caminho: `/api/local-models/${meus.maquina}/orders/${ids.ordem}/accept` }), { nome: "do proprio computador", semControle: "a ordem e de outro computador da dona; o caso de cima e o controle" }),
  ),
  "PUT /api/local-models/:machineId/sessions/:sessionId": linha(
    um("401 401 401 403 401 403 403 403 401", (ids) => ({ caminho: `/api/local-models/${ids.maquina}/sessions/${ids.turnoDoComputador}`, corpo: RELATO_DO_TURNO(ids.maquina, ids.turnoDoComputador) }), { comoDono: "modelos" }),
    um("401 401 401 403 401 403 403 404 401", (ids, meus) => ({ caminho: `/api/local-models/${meus.maquina}/sessions/${ids.turnoDoComputador}`, corpo: RELATO_DO_TURNO(meus.maquina, ids.turnoDoComputador) }), { nome: "do proprio computador", semControle: "a conversa e de outro computador da dona; o caso de cima e o controle" }),
  ),
  "PUT /api/local-models/:machineId": linha(
    um("401 401 401 403 401 403 403 403 401", (ids) => ({ caminho: `/api/local-models/${ids.maquina}`, corpo: { name: "do-bruno", os: "linux", appVersion: "0.1.0", programs: [], models: [], handledRequestId: 0 } }), { comoDono: "modelos" }),
    um("401 401 401 403 401 403 403 200 401", (_, meus) => ({ caminho: `/api/local-models/${meus.maquina}`, corpo: { name: "propria", os: "linux", appVersion: "0.1.0", programs: [], models: [], handledRequestId: 0 } }), { nome: "o proprio" }),
  ),
  "GET /api/computer/screen": linha(um("401 200 403 403 403 401 401 401 401", em("/api/computer/screen"))),
  // A documentacao da API: pelo gateway quem responde sao as do auth, nas linhas dele.
  "GET /docs": linha(um("200 200 200 200 200 200 200 200 200", em("/docs"))),
  "GET /openapi.json": linha(um("200 200 200 200 200 200 200 200 200", em("/openapi.json"))),
};

/** As rotas so do auth: as que nenhuma linha da API ja pede. */
export const AUTH: Matriz = {
  "GET /health/live": linha(um("200 200 200 200 200 200 200 200 200", em("/health/live"))),
  "GET /health/ready": linha(um("200 200 200 200 200 200 200 200 200", em("/health/ready"))),
  "GET /.well-known/jwks.json": linha(um("200 200 200 200 200 200 200 200 200", em("/.well-known/jwks.json"))),
  "GET /docs": linha(um("200 200 200 200 200 200 200 200 200", em("/docs"))),
  "GET /openapi.json": linha(um("200 200 200 200 200 200 200 200 200", em("/openapi.json"))),
  "GET /auth/me": linha(um("401 200 401 401 401 401 401 401 401", em("/auth/me"))),
  "POST /auth/login": linha(um("400 400 400 400 400 400 400 400 400", em("/auth/login", {}))),
  "POST /auth/token/refresh": linha(um("401 401 401 401 401 401 401 401 401", em("/auth/token/refresh", { refreshToken: "nenhum" }))),
  "POST /auth/logout": { descartavel: true, casos: [um("204 204 204 204 204 204 204 204 204", em("/auth/logout", { refreshToken: "nenhum" }))] },
  "POST /auth/logout-all": { descartavel: true, casos: [um("401 204 401 401 401 401 401 401 401", em("/auth/logout-all"))] },
  "POST /auth/invites/inspect": linha(um("401 401 401 401 401 401 401 401 401", em("/auth/invites/inspect", { token: "nenhum" }))),
  "POST /auth/invites/accept": linha(um("400 400 400 400 400 400 400 400 400", em("/auth/invites/accept", { token: "nenhum", password: "uma senha de teste longa", name: "x" }))),
  "POST /auth/admin/invites": linha(um("401 403 401 401 401 401 401 401 401", em("/auth/admin/invites", { email: "novo@example.test" }))),
  "GET /auth/access-keys": linha(um("401 200 401 401 401 401 401 401 401", em("/auth/access-keys"))),
  "POST /auth/access-keys": linha(um("401 201 401 401 401 401 401 401 401", em("/auth/access-keys", { name: "outra do bruno" }))),
  "DELETE /auth/access-keys/:keyId": linha(um("401 404 401 401 401 401 401 401 401", (ids) => ({ caminho: `/auth/access-keys/${ids.chaveDeAcesso}` }))),
  // Ligar o programa dos modelos a conta (ADR 0100): o codigo so com sessao; a troca pela chave, sem nenhuma, so com um codigo valido.
  "POST /auth/machine-pairings": linha(um("401 201 401 401 401 401 401 401 401", em("/auth/machine-pairings"))),
  "POST /auth/machine-pairings/pair": linha(
    um("401 401 401 401 401 401 401 401 401", em("/auth/machine-pairings/pair", { code: "codigo-que-nao-existe", machineId: MAQUINA_DA_ANA, name: "do bruno" })),
  ),
  "GET /auth/share-link": linha(um("401 200 401 401 401 401 401 401 401", em("/auth/share-link"))),
  "POST /auth/share-link": { descartavel: true, casos: [um("401 201 401 401 401 401 401 401 401", em("/auth/share-link"))] },
  "DELETE /auth/share-link": { descartavel: true, casos: [um("401 204 401 401 401 401 401 401 401", em("/auth/share-link"))] },
  "POST /auth/share-link/resolve": linha(um("401 401 401 401 401 401 401 401 401", em("/auth/share-link/resolve", { token: "nenhum" }))),
  "POST /api/computer/screen-ticket": linha(um("401 201 401 401 401 401 401 401 401", em("/api/computer/screen-ticket"))),
  "POST /api/computer/wake": linha(um("401 200 401 401 401 401 401 401 401", em("/api/computer/wake"))),
  "ALL /mcp": linha(um("401 401 401 200 200 401 401 401 401", em("/mcp", { jsonrpc: "2.0", id: 1, method: "ping" }))),
  "ALL /api/*": linha(um("401 404 403 403 403 401 401 401 401", em("/api/tasks/nao/existe"))),
  "ALL /api/transcription-worker/*": linha(um("401 401 401 403 401 404 403 403 401", em("/api/transcription-worker/nao-existe"))),
  "ALL /api/local-models/*": linha(um("401 401 401 403 401 403 403 404 401", (_, meus) => ({ caminho: `/api/local-models/${meus.maquina}/nao-existe` }))),
  "ALL /api/deploy-report/*": linha(um("401 401 401 403 401 403 404 403 401", em("/api/deploy-report/nao-existe"))),
};

/** A porta interna do auth: so o worker, com a credencial de conta de servico dele. */
export const INTERNO: Matriz = {
  "POST /internal/run-tokens": linha(um("401 401 401 401 401 401 401 401 200", (_, meus) => ({ caminho: "/internal/run-tokens", corpo: { userId: meus.userId, runId: "r", projectId: null, role: "researcher", destination: "app-mcp" } }))),
  "POST /internal/run-tokens/revoke": linha(um("401 401 401 401 401 401 401 401 204", (_, meus) => ({ caminho: "/internal/run-tokens/revoke", corpo: { userId: meus.userId, runId: "r", resumable: false } }))),
  "POST /internal/admin": linha(um("401 401 401 401 401 401 401 401 200", (_, meus) => ({ caminho: "/internal/admin", corpo: { userId: meus.userId } }))),
  "POST /internal/access-keys/owner": linha(um("401 401 401 401 401 401 401 401 200", (_, meus) => ({ caminho: "/internal/access-keys/owner", corpo: { key: meus.chave } }))),
  "POST /internal/computers/uses": linha(um("401 401 401 401 401 401 401 401 200", (_, meus) => ({ caminho: "/internal/computers/uses", corpo: { userId: meus.userId, useId: "u" } }))),
  "POST /internal/computers/uses/release": linha(um("401 401 401 401 401 401 401 401 204", (_, meus) => ({ caminho: "/internal/computers/uses/release", corpo: { userId: meus.userId, useId: "u" } }))),
};
