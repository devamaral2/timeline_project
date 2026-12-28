import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentsStore, openAgentsDatabase } from "@repo/agents/store";
import { sql } from "@repo/sqlite";
import { SHARE_TOKEN_HEADER } from "@repo/contracts/share-link";
import { SqliteWriteRequestStore } from "@repo/domain/persistence";
import { createSqliteTestContext } from "@repo/domain/testing";
import { createApiTestApp, trustAuth, type ApiTestApp } from "../../apps/api/src/testing/create-api-test-app";
import { fakeSkillRepository } from "../../apps/api/src/testing/fake-skill-repository";
import { PostgresDeviceKeyRepository } from "../../apps/auth/src/auth-core/persistence/postgres-device-key.repository";
import { PostgresUserRepository } from "../../apps/auth/src/auth-core/persistence/postgres-user.repository";
import { ANONYMOUS_CONTEXT } from "../../apps/auth/src/common/request-context";
import { CryptoSecretGenerator } from "../../apps/auth/src/common/secret-generator";
import { IssueDeviceKeyUseCase } from "../../apps/auth/src/features/device-keys/usecases/issue-device-key.usecase";
import { createAuthInternalServer, type AuthInternalServer } from "../../apps/auth/src/server/internal-server";
import { seedPerson, signIn, type Person } from "../../apps/auth/src/testing/access-key-fixtures";
import { createTestApp, type TestApp } from "../../apps/auth/src/testing/create-test-app";
import { startFakeHttpServer, type FakeHttpServer } from "../../apps/auth/src/testing/fake-http-server";

/**
 * O app montado como em producao para a matriz de isolamento: o auth de verdade na frente da API de verdade, a porta interna
 * do auth exigindo a credencial do worker, e duas pessoas. A Ana e a dona de tudo o que a matriz pede; o Bruno pede, com
 * cada tipo de credencial que uma pessoa tem.
 */

/** O texto que so os dados da Ana carregam: nada dele pode aparecer numa resposta a outra pessoa. */
export const MARCA = "marca-da-ana-7f3a";
/** O GitHub de mentira de onde a Ana instala a skill dela. */
const SKILLS_DE_TESTE = fakeSkillRepository({ "ana/skills": { "skill-da-ana/SKILL.md": `---\nname: skill-da-ana\ndescription: ${MARCA}\n---\n\n${MARCA}\n` } });

/** O computador da Ana e o que cada pessoa tem de seu: a chave do programa dos modelos do Bruno e presa ao dele. */
export const MAQUINA_DA_ANA = "a0a0a0a0-a0a0-4a0a-8a0a-a0a0a0a0a0a0";
export const MAQUINA_PROPRIA = "c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c0";

/** A credencial de conta de servico do worker, no lugar do token do Kubernetes. */
export const CREDENCIAL_DO_WORKER = "credencial-do-worker";

/** As credenciais da matriz. Cada linha diz o que cada uma recebe. */
export const CREDENCIAIS = ["nenhuma", "outra", "link", "chave", "execucao", "transcricao", "deploy", "modelos", "interna"] as const;
export type Credencial = (typeof CREDENCIAIS)[number];
export type Identidade = Credencial | "dono" | "linkDoDono";

/** Tudo o que uma pessoa usa para pedir: os cabecalhos de cada identidade e quem ela e. */
export interface Credenciais {
  userId: string;
  sessao: Record<string, string>;
  link: Record<string, string>;
  chave: Record<string, string>;
  chaveId: string;
  execucao: Record<string, string>;
  execucaoId: string;
  transcricao: Record<string, string>;
  deploy: Record<string, string>;
  /** A chave do programa dos modelos (ADR 0100), presa a um computador da pessoa. */
  modelos: Record<string, string>;
}

export interface Mundo {
  api: ApiTestApp;
  auth: TestApp;
  interno: AuthInternalServer;
  internoUrl: string;
  mcp: FakeHttpServer;
  ana: Credenciais;
  bruno: Credenciais;
  /** A sessao de uma pessoa nova, para o pedido que acaba com a credencial de quem pede (sair, trocar o link). */
  sessaoDescartavel(): Promise<Record<string, string>>;
  /** Pede ao gateway com os cabecalhos dados e devolve a resposta crua. */
  pedir(metodo: string, caminho: string, cabecalhos: Record<string, string>, corpo?: unknown, base?: string): Promise<Resposta>;
  /** Para o turno de uma conversa numa pergunta com uma opcao (`1`), como o worker faria, e devolve a execucao dele. */
  perguntar(pessoa: Credenciais, conversa: string): Promise<string>;
  /** Grava um pedido de aprovacao de escrita da pessoa, como o worker faria, e devolve o id dele. */
  reter(pessoa: Credenciais, runId: string, threadId: string): Promise<string>;
  close(): Promise<void>;
}

export interface Resposta {
  status: number;
  corpo: string;
  cabecalhos: Record<string, string>;
}

const bearer = (token: string): Record<string, string> => ({ authorization: `Bearer ${token}` });

async function emitirChaveDeDispositivo(auth: TestApp, pessoa: Person, permission: "transcription:work" | "deploy:report") {
  const emitir = new IssueDeviceKeyUseCase(
    new PostgresUserRepository(auth.core.database),
    new PostgresDeviceKeyRepository(auth.core.database),
    { now: () => new Date() },
    new CryptoSecretGenerator(),
  );
  return (await emitir.execute({ email: pessoa.email, label: permission, permission, context: ANONYMOUS_CONTEXT })).key;
}

/** O token por execucao num lugar so: quando o auth passar a conferir se a execucao esta viva, muda aqui. */
async function emitirTokenDeExecucao(auth: TestApp, userId: string, runId: string): Promise<string> {
  return (await auth.core.issueRunToken.execute({ userId, runId, projectId: null, role: "researcher", destination: "app-mcp" })).token;
}

async function credenciaisDe(auth: TestApp, nome: string, maquina: string): Promise<Credenciais> {
  const pessoa = await signIn(auth, await seedPerson(auth.core.database, nome));
  const sessao = bearer(pessoa.accessToken);
  const criar = async <T>(caminho: string, corpo?: unknown): Promise<T> => {
    const resposta = await fetch(`${auth.url}${caminho}`, {
      method: "POST",
      headers: { ...sessao, ...(corpo === undefined ? {} : { "content-type": "application/json" }) },
      ...(corpo === undefined ? {} : { body: JSON.stringify(corpo) }),
    });
    if (resposta.status !== 201) throw new Error(`${caminho} respondeu ${resposta.status}`);
    return (await resposta.json()) as T;
  };
  const chave = await criar<{ id: string; key: string }>("/auth/access-keys", { name: `agente ${nome === "ana" ? MARCA : nome}` });
  const link = await criar<{ token: string }>("/auth/share-link");
  // Como o programa entra: a pessoa pede o codigo com a sessao, e ele o troca pela chave do computador dele.
  const { code } = await criar<{ code: string }>("/auth/machine-pairings");
  const programa = await criar<{ key: string }>("/auth/machine-pairings/pair", { code, machineId: maquina, name: "computador" });
  const execucaoId = `execucao-de-${nome}`;
  return {
    userId: pessoa.id,
    sessao,
    link: { [SHARE_TOKEN_HEADER]: link.token },
    chave: bearer(chave.key),
    chaveId: chave.id,
    execucao: bearer(await emitirTokenDeExecucao(auth, pessoa.id, execucaoId)),
    execucaoId,
    transcricao: bearer(await emitirChaveDeDispositivo(auth, pessoa, "transcription:work")),
    deploy: bearer(await emitirChaveDeDispositivo(auth, pessoa, "deploy:report")),
    modelos: bearer(programa.key),
  };
}

export async function montarMundo(): Promise<Mundo> {
  const ctx = await createSqliteTestContext();
  const dir = mkdtempSync(join(tmpdir(), "isolamento-"));
  const agentsDatabasePath = join(dir, "agents.sqlite");
  const agentsDatabase = openAgentsDatabase(agentsDatabasePath);
  const agents = new AgentsStore(agentsDatabase);
  const trust = trustAuth();
  const api = await createApiTestApp(
    { API_DATABASE_PATH: ctx.path, AGENT_FILES_DIR: join(dir, "arquivos") },
    { agentsDatabasePath, alsoTrust: trust.keys, agentRunUpdates: { pollMs: 20, keepAliveMs: 200 }, machineOrders: { waitMs: 300, recheckMs: 50 }, skillRepository: SKILLS_DE_TESTE },
  );
  const mcp = await startFakeHttpServer(() => ({ status: 200, body: "mcp" }));
  const auth = await createTestApp(
    { API_SERVICE_URL: api.url, MCP_SERVICE_URL: mcp.url, AUTH_KEY_ENCRYPTION_KEY: randomBytes(32).toString("base64url") },
    { ensureSigningKey: true },
  );
  trust.follow(auth.url);
  const interno = createAuthInternalServer({
    issueRunToken: auth.core.issueRunToken,
    runRevocations: auth.core.runRevocations,
    accessKeys: auth.core.authenticateAccessKey,
    isAdmin: (userId) => auth.core.authorizationService.isAdmin(userId),
    logger: auth.logger,
    workerCredential: { verify: async (credencial) => credencial === CREDENCIAL_DO_WORKER },
  });
  const internoUrl = (await interno.listen(0)).replace("0.0.0.0", "127.0.0.1");

  let descartaveis = 0;
  return {
    async sessaoDescartavel() {
      const pessoa = await signIn(auth, await seedPerson(auth.core.database, `descartavel-${++descartaveis}`));
      return bearer(pessoa.accessToken);
    },
    api,
    auth,
    interno,
    internoUrl,
    mcp,
    ana: await credenciaisDe(auth, "ana", MAQUINA_DA_ANA),
    bruno: await credenciaisDe(auth, "bruno", MAQUINA_PROPRIA),
    async pedir(metodo, caminho, cabecalhos, corpo, base = auth.url) {
      const resposta = await fetch(`${base}${caminho}`, {
        method: metodo,
        headers: { ...cabecalhos, ...(corpo === undefined ? {} : { "content-type": "application/json" }) },
        ...(corpo === undefined ? {} : { body: JSON.stringify(corpo) }),
        signal: AbortSignal.timeout(20_000),
      });
      const stream = resposta.headers.get("content-type")?.startsWith("text/event-stream") === true;
      // O stream nao acaba sozinho: so o status e os cabecalhos contam.
      if (stream) await resposta.body?.cancel();
      return {
        status: resposta.status,
        corpo: stream ? "" : await resposta.text(),
        cabecalhos: Object.fromEntries(resposta.headers.entries()),
      };
    },
    async perguntar(pessoa, conversa) {
      const [run] = await agents.runs.list(pessoa.userId, { conversationId: conversa });
      if (!run) throw new Error(`a conversa ${conversa} nao tem execucao`);
      await agentsDatabase.execute(sql`UPDATE agent_jobs SET status = 'succeeded' WHERE run_id = ${run.id}`);
      await agents.runs.update(run.id, { status: "awaiting_user", meta: { askUser: { question: MARCA, options: [{ id: "1", text: MARCA }] } } });
      return run.id;
    },
    async reter(pessoa, runId, threadId) {
      const agora = new Date();
      const { id } = await new SqliteWriteRequestStore(ctx.db).create({
        userId: pessoa.userId, runId, threadId, toolCallId: "call-0", service: "github", tool: "create_issue", operation: "issue.create",
        destination: { target: "ana/app" }, allowable: true, // A execucao entra nos parametros: a acao identica na mesma thread nao viraria um segundo pedido.
        args: JSON.stringify({ title: MARCA, body: runId }), digest: "0".repeat(64),
        card: { action: MARCA, fields: [{ label: "Título", value: MARCA }] }, origin: "model", createdAt: agora, expiresAt: new Date(agora.getTime() + 3_600_000),
      });
      return id;
    },
    async close() {
      await interno.close();
      await auth.close();
      await mcp.close();
      await api.close();
      agentsDatabase.close();
      await ctx.stop();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
