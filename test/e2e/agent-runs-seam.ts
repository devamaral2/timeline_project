import { sanitizeEntries } from "../../packages/sanitizer/dist";
import { AgentsStore, openUpToDateAgentsDatabase, type AgentRun, type AgentsStore as AgentsStoreType } from "../../packages/agents/dist/store";
import { sql } from "../../packages/sqlite/dist";

/**
 * A costura do e2e com o `agents.db`. O worker de verdade roda no e2e (`global-setup.ts`) com o modelo simulado de
 * `model-mocks.mjs`: quem cria e conduz a execucao e ele, e o cenario so a le (`readRun`, `waitForRun`) pelos mesmos
 * repositorios que o worker usa (`@repo/agents/store`, sem pi). O unico atalho de escrita e `enqueueHeldRun`: uma execucao
 * na fila que o worker nao pega, para o que so existe enquanto ela espera. Nenhum codigo de producao ganha um desvio.
 */

function agentsStore(): AgentsStoreType {
  const path = process.env.E2E_AGENTS_DATABASE_PATH;
  if (!path) throw new Error("E2E agents database was not started by Playwright globalSetup");
  return new AgentsStore(openUpToDateAgentsDatabase(path));
}

/** Abre o `agents.db`, roda `work` e fecha: cada passo do cenario tem a sua conexao, como cada processo da producao. */
export async function withAgentsStore<T>(work: (store: AgentsStoreType) => Promise<T>): Promise<T> {
  const store = agentsStore();
  try {
    return await work(store);
  } finally {
    await store.database.close();
  }
}

/** A execucao como esta no `agents.db`, para o cenario conferir o que a tela pediu. */
export async function readRun(runId: string) {
  return withAgentsStore(async (store) => ({
    run: await store.runs.get(runId),
    job: await store.jobs.forRun(runId),
  }));
}

const FINAL = new Set<AgentRun["status"]>(["succeeded", "failed", "cancelled"]);

/** Espera o worker levar a execucao a um dos estados (padrao: um estado final) e devolve a execucao. */
export async function waitForRun(runId: string, statuses?: readonly AgentRun["status"][], timeoutMs = 30_000): Promise<AgentRun> {
  const accepts = (status: AgentRun["status"]) => (statuses ? statuses.includes(status) : FINAL.has(status));
  const deadline = Date.now() + timeoutMs;
  let last: AgentRun | undefined;
  while (Date.now() < deadline) {
    last = (await readRun(runId)).run;
    if (last && accepts(last.status)) return last;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`A execucao ${runId} nao chegou a ${statuses?.join("|") ?? "um estado final"} (ultimo: ${last?.status ?? "nao existe"})`);
}

/**
 * Uma execucao do agente geral que fica na fila: o job so fica disponivel daqui a uma hora, entao o worker nunca a pega
 * dentro do cenario. Serve ao que so existe enquanto a execucao espera (a lista "Na fila", o cancelamento imediato).
 */
export async function enqueueHeldRun(userId: string, prompt: string): Promise<string> {
  return withAgentsStore(async (store) => {
    const { run, job } = await store.enqueueRun({ userId, kind: "general-agent", payload: { prompt } });
    await store.database.execute(sql`UPDATE agent_jobs SET available_at = ${new Date(Date.now() + 3_600_000)} WHERE id = ${job.id}`);
    return run.id;
  });
}

/**
 * Uma conversa de chat do `agents.db` com um turno, como o worker a deixaria: serve ao cenario que controla o titulo, o
 * turno e a situacao da conversa sem esperar o worker. O job nasce segurado (o worker nunca o pega) e, com `finished`, e fechado aqui com a resposta, pelas mesmas portas do
 * worker: `jobs.complete` com a cerca do lease. Devolve o id da conversa, que e o que `GET /api/requests/:id` serve.
 */
export async function seedChatConversation(
  userId: string,
  options: { title: string; text: string; answer?: string; finished?: boolean },
): Promise<string> {
  return withAgentsStore(async (store) => {
    const { conversation } = await store.conversations.create({ userId, title: options.title });
    const { run, job } = await store.enqueueTurn(conversation.id, { userId, turnId: `${conversation.id}-t0`, payload: { text: options.text, route: "steps" } });
    const at = new Date();
    if (!options.finished) {
      await store.database.execute(sql`UPDATE agent_jobs SET available_at = ${new Date(at.getTime() + 3_600_000)} WHERE id = ${job.id}`);
      return conversation.id;
    }
    // A resposta que o worker grava no log da execucao e de onde a leitura do pedido tira a mensagem do turno.
    await store.log.append(run.id, sanitizeEntries([{ type: "message", payload: { message: { role: "assistant", content: [{ type: "text", text: options.answer ?? "Pronto." }] } } }]));
    // Pega o job como o worker pega (running, com lease e cerca) e o fecha com a resposta.
    await store.database.execute(sql`UPDATE agent_jobs SET status = 'running', attempts = 1, fencing_token = 1, lease_until = ${new Date(at.getTime() + 60_000)}, updated_at = ${at} WHERE id = ${job.id}`);
    await store.database.execute(sql`UPDATE agent_runs SET status = 'running', started_at = ${at}, updated_at = ${at} WHERE id = ${run.id}`);
    await store.jobs.complete({ jobId: job.id, fencingToken: 1 }, { status: "succeeded", result: { text: options.answer ?? "Pronto." } });
    return conversation.id;
  });
}

/** Uma etapa do deploy plantado: o texto do log, quando ha, vira o `logBytes` que o instantaneo declara. */
export interface PlantedDeployStep {
  id: string;
  state: "pending" | "running" | "passed" | "failed" | "stopped" | "warning" | "skipped";
  note?: string;
  log?: string;
}

/**
 * Uma execucao `deploy` no `agents.db`, como o pipeline a relata (`AgentsStoreDeployRunReports`): `external_key` e o id do
 * relato, o instantaneo e o `payload`, o log de cada etapa entra pelo `runLogs` antes de a execucao fechar. Serve ao cenario
 * que le o deploy pela tela (`/execucoes/<id>`): nenhum codigo de producao ganha um desvio. Devolve o id da execucao.
 */
export async function plantDeployRun(
  userId: string,
  options: { reportId: string; steps: PlantedDeployStep[]; status: "completed" | "failed"; conclusion: string },
): Promise<string> {
  const startedAt = new Date(Date.now() - 600_000);
  const finishedAt = new Date(Date.now() - 60_000);
  const snapshot = {
    commit: "09a2a336f1c0d5e8b7a6f5e4d3c2b1a098765432",
    message: "Merge pull request #248",
    trigger: "timer",
    startedAt: startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    status: options.status,
    conclusion: options.conclusion,
    sessions: [{
      id: "unit-build",
      title: "Unit e build",
      steps: options.steps.map((step) => ({
        id: step.id, name: step.id, state: step.state, light: false, note: step.note ?? null,
        startedAt: startedAt.toISOString(), finishedAt: finishedAt.toISOString(),
        logBytes: step.log ? new TextEncoder().encode(step.log).length : 0,
      })),
    }],
  };
  return withAgentsStore(async (store) => {
    const { run } = await store.recordRun({
      userId, kind: "deploy", externalKey: options.reportId, status: "running", phase: "running", payload: snapshot,
      meta: { title: `Deploy braid ${options.reportId}`, commit: snapshot.commit }, startedAt,
    });
    for (const step of options.steps) {
      if (!step.log) continue;
      await store.runLogs.append({
        userId, runId: run.id, stream: step.id, offset: 0, bytes: new TextEncoder().encode(step.log).length, text: step.log, receivedAt: startedAt,
      });
    }
    await store.settleRun(
      run.id,
      { status: options.status === "completed" ? "succeeded" : "failed", phase: options.status, ...(options.status === "failed" ? { error: options.conclusion } : {}), payload: snapshot, finishedAt },
      { userId },
    );
    return run.id;
  });
}
