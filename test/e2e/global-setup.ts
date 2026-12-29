import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createServer } from "node:net";
import { join, relative, resolve, sep } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";
import { execFile } from "node:child_process";

import { FREE_MODEL, FREE_REQUEST_LIMIT } from "./model-mocks.mjs";

const root = resolve(__dirname, "../..");
/** O lease dos jobs de agente no e2e (o cancelamento nao depende dele: ver `AGENTS_CANCEL_POLL_MS`). */
const AGENTS_LEASE_MS = 9000;
/** A consulta do cancelamento do worker: a espera maxima que a tela mostra no cancelamento (independe do lease). */
const AGENTS_CANCEL_POLL_MS = 2000;
const exec = promisify(execFile);

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Cannot reserve E2E port");
  await new Promise<void>((ok) => server.close(() => ok()));
  return address.port;
}

async function command(args: string[], env: NodeJS.ProcessEnv): Promise<void> {
  try {
    await exec("pnpm", args, { cwd: root, env, maxBuffer: 4_000_000 });
  } catch (error) {
    const failure = error as Error & { stdout?: string; stderr?: string };
    throw new Error(`${args.join(" ")} failed\n${failure.stdout ?? ""}\n${failure.stderr ?? failure.message}`);
  }
}

function start(args: string[], env: NodeJS.ProcessEnv): { child: ChildProcess; logs: () => string } {
  const child = spawn(args[0], args.slice(1), { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) {
    stream?.on("data", (chunk: Buffer) => { output = (output + chunk.toString()).slice(-12_000); });
  }
  return { child, logs: () => output };
}

async function ready(url: string, process: { child: ChildProcess; logs: () => string }): Promise<void> {
  for (let attempt = 0; attempt < 180; attempt++) {
    if (process.child.exitCode !== null) throw new Error(`E2E service exited: ${process.logs()}`);
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
      if (response.status < 500) return;
    } catch { /* service is not listening yet */ }
    await new Promise((ok) => setTimeout(ok, 500));
  }
  throw new Error(`E2E service did not become ready: ${url}\n${process.logs()}`);
}

/** O worker nao tem porta HTTP: pronto e a linha que ele escreve depois de abrir os dois bancos e subir os contextos. */
async function workerReady(process: { child: ChildProcess; logs: () => string }): Promise<void> {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (process.child.exitCode !== null) throw new Error(`E2E worker exited: ${process.logs()}`);
    if (process.logs().includes("Worker pronto")) return;
    await new Promise((ok) => setTimeout(ok, 250));
  }
  throw new Error(`E2E worker did not become ready\n${process.logs()}`);
}

/** Um par descartável do vault (ADR 0066) para a rodada do e2e: a API só cifra, o worker abre e confere. */
function throwawayVaultPair(): { publicKey: string; privateKey: string } {
  const { publicKey, privateKey } = generateKeyPairSync("x25519", {
    publicKeyEncoding: { type: "spki", format: "der" },
    privateKeyEncoding: { type: "pkcs8", format: "der" },
  });
  return { publicKey: `v1:${publicKey.toString("base64url")}`, privateKey: `v1:${privateKey.toString("base64url")}` };
}

/** O que o `next start` nao le: o cache da compilacao, a copia para o container e a pasta do `next dev` da worktree. */
const NOT_SERVED = new Set(["cache", "standalone", "dev"]);

/**
 * Uma copia do web compilado, so desta rodada: o endereco do auth fica gravado na compilacao (o rewrite de `/api`), e o daqui
 * tem porta sorteada. Falha se o rewrite mudar de forma: calado, o teste falaria com o auth de outro lugar.
 */
async function copyWebBuild(target: string, authUrl: string): Promise<void> {
  const built = resolve(root, "apps/web/.next");
  await cp(built, target, { recursive: true, filter: (path) => !NOT_SERVED.has(relative(built, path).split(sep)[0]) });
  const manifestPath = join(target, "routes-manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as { rewrites: Record<string, { source: string; destination: string }[]> };
  const api = Object.values(manifest.rewrites).flat().filter((rewrite) => rewrite.source === "/api/:path*");
  if (api.length !== 1) throw new Error(`O web compilado devia ter um rewrite de /api/:path* e tem ${api.length}`);
  api[0].destination = `${authUrl}/api/:path*`;
  await writeFile(manifestPath, JSON.stringify(manifest));
}

async function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  child.kill("SIGTERM");
  await Promise.race([
    new Promise<void>((ok) => child.once("exit", () => ok())),
    new Promise<void>((ok) => setTimeout(ok, 5000)),
  ]);
  if (child.exitCode === null) child.kill("SIGKILL");
}

export default async function globalSetup(): Promise<() => Promise<void>> {
  const nextBuildId = randomUUID().replaceAll("-", "");
  const nextBuildPath = resolve(root, `apps/web/.next-e2e-${nextBuildId}`);
  const processes: ChildProcess[] = [];
  // O web roda compilado, como em producao. `BRAID_E2E_WEB=dev` usa o `next dev`: mais lento, e com os avisos do React no console.
  const devWeb = process.env.BRAID_E2E_WEB === "dev";
  // A API e o auth guardam tudo em arquivos SQLite (ADR 0024 e 0025): um diretorio temporario por execucao.
  const dataDir = await mkdtemp(join(tmpdir(), "e2e-data-"));
  const authDatabasePath = join(dataDir, "auth.sqlite");
  async function cleanup(): Promise<void> {
    await Promise.all(processes.reverse().map(stop));
    await rm(nextBuildPath, { recursive: true, force: true });
    await rm(dataDir, { recursive: true, force: true });
  }

  try {

    const [apiPort, authPort, webPort, screenBoxPort, mcpPort] = await Promise.all([freePort(), freePort(), freePort(), freePort(), freePort()]);
    // A tela do computador: a API fala com um roteador de boxes que o cenario de `computer-screen` sobe nesta porta.
    const apiUrl = `http://127.0.0.1:${apiPort}`;
    const authUrl = `http://127.0.0.1:${authPort}`;
    // `localhost`, e nao 127.0.0.1: compilado, o web grava a sessao em cookie `secure`, que o Playwright so manda por HTTP a ele.
    const webUrl = `http://localhost:${webPort}`;
    const vault = throwawayVaultPair();
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      // A pública do vault vai no ambiente dos serviços; a privada só no processo do worker (como em produção).
      VAULT_PUBLIC_KEY: vault.publicKey,
      NODE_ENV: "test",
      API_DATABASE_PATH: join(dataDir, "api.sqlite"),
      AGENTS_DATABASE_PATH: join(dataDir, "agents.sqlite"),
      AUTH_DATABASE_PATH: authDatabasePath,
      AUTH_KEY_ENCRYPTION_KEY: randomBytes(32).toString("base64url"),
      AUTH_WEB_APP_URL: webUrl,
      API_SERVICE_URL: apiUrl,
      BACKEND_URL: authUrl,
      AUTH_SERVICE_URL: authUrl,
      API_HOST: "127.0.0.1",
      API_PORT: String(apiPort),
      AUTH_HOST: "127.0.0.1",
      AUTH_PORT: String(authPort),
      // O MCP do app atras do auth (ADR 0060), na porta desta rodada. Vazio, o web mostra o endereco do auth daqui.
      MCP_PORT: String(mcpPort),
      MCP_SERVICE_URL: `http://127.0.0.1:${mcpPort}`,
      MCP_PUBLIC_URL: "",
      // Sem a porta interna do auth: a de um `.env.local` e a do `pnpm dev`, que pode estar no ar.
      AUTH_INTERNAL_PORT: "",
      AUTH_INTERNAL_URL: "",
      // A roteadora e a conferencia do que entra de fora tambem sao simuladas: sem a chave o pedido iria sempre ao agente geral
      // e o conteudo ficaria retido.
      FREE_MODEL_API_KEY: "e2e-mocked-key",
      // O uso gratis (spec #436): cada pessoa nova tem este total de pedidos no modelo do app, simulado por `model-mocks.mjs`.
      // Pequeno para `uso-gratis.e2e.spec.ts` esgota-lo; os cenarios que ligam um provedor nao o gastam.
      FREE_MODEL,
      FREE_REQUEST_LIMIT: String(FREE_REQUEST_LIMIT),
      // Cada arquivo faz dois logins pela tela; o padrao de 30 por IP em 15 min travava o login no meio da suite.
      AUTH_PASSWORD_IP_LIMIT: "100000",
      // O chat segue roteadora -> agente do worker, e o caminho rapido do banco usa o mesmo modelo barato; todos respondidos por
      // `model-mocks.mjs` (nada sai da maquina).
      // Os usuarios daqui nascem a cada rodada: a chave do dono de um `.env.local` e de outro banco e nao vale para eles. Vazia,
      // a variavel do arquivo nao a substitui, e o Claude Code e o box local ficam desligados.
      BRAID_OWNER_ACCESS_KEY: "",
      // O worker de verdade roda as execucoes de agente no e2e (processo a parte, como em producao), com o provedor `openrouter`
      // do pi-ai simulado por `model-mocks.mjs` (o modelo e a chave sao os do usuario do cenario, `connect-model.ts`). A API e o worker
      // leem a mesma consulta de cancelamento: dela sai a espera maxima que a tela mostra no cancelamento. Fila olhada a cada 100 ms.
      WORKER_AGENTS_LEASE_MS: String(AGENTS_LEASE_MS),
      WORKER_AGENTS_CANCEL_POLL_MS: String(AGENTS_CANCEL_POLL_MS),
      WORKER_AGENTS_POLL_MS: "100",
      WEB_PORT: String(webPort),
      E2E_NEXT_BUILD_ID: nextBuildId,
    };

    const webFilter = devWeb ? [] : ["--filter=@repo/web"];
    // Na bateria a etapa `build` acabou de compilar tudo, e a integracao esta lendo os mesmos `dist/`.
    // Com o ambiente de fora: as portas sorteadas entram na chave do cache do turbo, e nada seria reaproveitado.
    if (!process.env.BRAID_DIST_READY) await command(["turbo", "run", "build", "--filter=@repo/api", "--filter=@repo/worker", "--filter=@repo/auth", "--filter=@repo/mcp", "--filter=@repo/timeline", "--filter=@repo/theme", ...webFilter], process.env);
    // O entrypoint do container migra app.db e agents.db uma vez antes dos processos; aqui e o mesmo passo.
    await Promise.all([
      command(["run", "db:migrate"], env),
      command(["--filter", "@repo/auth", "run", "db:migrate"], env),
    ]);

    const preload = resolve(__dirname, "external-mocks.mjs");
    // So na API: o worker com um box local passaria a chama-lo nas execucoes.
    const screenEnv = { AGENT_LOCAL_BOX_URL: `http://127.0.0.1:${screenBoxPort}` };
    const api = start([process.execPath, "--import", preload, resolve(root, "apps/api/dist/main.js")], { ...env, ...screenEnv });
    processes.push(api.child);
    await ready(`${apiUrl}/api/tasks`, api);
    const auth = start([process.execPath, "--import", preload, resolve(root, "apps/auth/dist/main.js")], env);
    processes.push(auth.child);
    await ready(`${authUrl}/health/ready`, auth);
    // O MCP nao tem segredo proprio: o auth entrega a ele a chave de acesso ou o token por execucao.
    const mcp = start([process.execPath, resolve(root, "apps/mcp/dist/main.js")], { ...env, MCP_HOST: "127.0.0.1" });
    processes.push(mcp.child);
    await ready(`http://127.0.0.1:${mcpPort}/health`, mcp);
    const worker = start([process.execPath, "--import", preload, resolve(root, "apps/worker/dist/main.js")], {
      ...env,
      VAULT_PRIVATE_KEY: vault.privateKey,
    });
    processes.push(worker.child);
    await workerReady(worker);
    if (!devWeb) await copyWebBuild(nextBuildPath, authUrl);
    const web = devWeb
      ? start(["pnpm", "--filter", "@repo/web", "run", "dev"], { ...env, NODE_ENV: "development" })
      : start(["pnpm", "--filter", "@repo/web", "exec", "next", "start", "-p", String(webPort)], { ...env, NODE_ENV: "production" });
    processes.push(web.child);
    await ready(webUrl, web);

    // Playwright forwards these generated values to workers. No user-supplied test DB URL is needed.
    process.env.E2E_AUTH_DATABASE_PATH = authDatabasePath;
    // O worker de agentes roda no e2e: o cenario cria a execucao pela tela ou pela API e le o resultado no agents.db.
    process.env.E2E_AGENTS_DATABASE_PATH = env.AGENTS_DATABASE_PATH;
    // O processo do worker: a fumaca confere que ele e outro que o do teste.
    process.env.E2E_WORKER_PID = String(worker.child.pid);
    process.env.E2E_WEB_URL = webUrl;
    process.env.E2E_SCREEN_BOX_PORT = String(screenBoxPort);
    // O endereco publico (o auth), por onde a chave de acesso chama a API e o MCP.
    process.env.E2E_AUTH_URL = authUrl;
    return cleanup;
  } catch (error) {
    await cleanup();
    throw error;
  }
}
