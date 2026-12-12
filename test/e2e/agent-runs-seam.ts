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
 * Uma conversa de chat do `agents.db` com um turno, como o worker a deixaria: e como o cenario tem a conversa "da criacao
 * nova" sem ligar `requestCreation: "agents"` na API do e2e (o `main.js` ainda nao tem essa chave, S22b a vira por padrao).
 * O job nasce segurado (o worker nunca o pega) e, com `finished`, e fechado aqui com a resposta, pelas mesmas portas do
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
    await store.log.append(run.id, [{ type: "message", payload: { message: { role: "assistant", content: [{ type: "text", text: options.answer ?? "Pronto." }] } } }]);
    // Pega o job como o worker pega (running, com lease e cerca) e o fecha com a resposta.
    await store.database.execute(sql`UPDATE agent_jobs SET status = 'running', attempts = 1, fencing_token = 1, lease_until = ${new Date(at.getTime() + 60_000)}, updated_at = ${at} WHERE id = ${job.id}`);
    await store.database.execute(sql`UPDATE agent_runs SET status = 'running', started_at = ${at}, updated_at = ${at} WHERE id = ${run.id}`);
    await store.jobs.complete({ jobId: job.id, fencingToken: 1 }, { status: "succeeded", result: { text: options.answer ?? "Pronto." } });
    return conversation.id;
  });
}
