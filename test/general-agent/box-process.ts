import { type ChildProcess, spawn } from "node:child_process";
import { generateKeyPairSync, sign } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer as createHttpServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { RunTokenIssuer } from "../../apps/worker/src/agents/run-token/run-token-issuer";

/**
 * SO PARA TESTES: o box do coder (`apps/agent-box`) como um processo de verdade, numa pasta temporaria e com
 * `AGENT_BOX_ALLOW_HOST=1`. O worker o alcanca so por HTTP, como em producao; o teste o derruba com SIGKILL para mostrar o que
 * o worker faz quando o box some no meio de uma chamada.
 */
const BOX_DIR = resolve(__dirname, "../../apps/agent-box");

/** O dono padrao do box dos testes. */
export const BOX_OWNER = "u1";

/** Um auth de mentira para o box de verdade: publica o JWKS e assina o token por execucao como o auth o faz (ADR 0061). */
export interface BoxAuth {
  jwksUrl: string;
  /** O emissor que o worker usa: devolve um token novo por execucao com os campos pedidos. */
  issuer: RunTokenIssuer;
  token(input: { runId: string; projectId: string; userId?: string }): string;
  close(): Promise<void>;
}

export async function startBoxAuth(): Promise<BoxAuth> {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const kid = "k1";
  const jwk = { ...publicKey.export({ format: "jwk" }), kid };
  const server: Server = createHttpServer((_request, response) => {
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ keys: [jwk] }));
  });
  await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const signed = (claims: { sub: string; run: string; role?: string; prj?: string | null; aud?: string }) => {
    const now = Math.floor(Date.now() / 1000);
    const head = part({ alg: "EdDSA", typ: "run+jwt", kid });
    const body = part({ sub: claims.sub, run: claims.run, role: claims.role ?? "coder", prj: claims.prj ?? null, aud: claims.aud ?? "computer", iat: now, exp: now + 3600, jti: "j-1" });
    const input = `${head}.${body}`;
    return `${input}.${sign(null, Buffer.from(input), privateKey).toString("base64url")}`;
  };
  const token = (input: { runId: string; projectId: string; userId?: string }) => signed({ sub: input.userId ?? BOX_OWNER, run: input.runId, prj: input.projectId });
  const issuer: RunTokenIssuer = {
    lease: (request) => {
      const refused = new AbortController();
      return {
        token: async () => signed({ sub: request.userId, run: request.runId, role: request.role, prj: request.projectId, aud: request.destination }),
        refused: refused.signal,
        close: () => refused.abort(),
      };
    },
  };
  return {
    jwksUrl: `${base}/.well-known/jwks.json`,
    issuer,
    token,
    close: () => new Promise<void>((resolveClose) => { server.close(() => resolveClose()); server.closeAllConnections(); }),
  };
}

export interface BoxProcess {
  /** O endereco do box, sem o caminho: o que o worker recebe em `AGENT_LOCAL_BOX_URL`. */
  url: string;
  /** `WORKSPACE_ROOT`: a pasta de cada projeto fica aqui. */
  root: string;
  /** Mata o processo na hora (SIGKILL), sem deixar o box fechar nada. */
  kill(): Promise<void>;
  /** Mata o processo (se ainda vive) e apaga a pasta. */
  stop(): Promise<void>;
  /** O dono do box (`AGENT_BOX_OWNER_USER_ID`). */
  owner: string;
}

const freePort = (): Promise<number> =>
  new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolvePort(port));
    });
  });

const exited = (child: ChildProcess): Promise<void> => new Promise((done) => (child.exitCode !== null || child.signalCode !== null ? done() : child.once("exit", () => done())));

async function waitHealthy(url: string, child: ChildProcess, output: () => string): Promise<void> {
  const limit = Date.now() + 30_000;
  while (Date.now() < limit) {
    if (child.exitCode !== null) throw new Error(`o box saiu antes de subir: ${output()}`);
    try {
      if ((await fetch(`${url}/health`)).ok) return;
    } catch {
      // Ainda subindo.
    }
    await new Promise((done) => setTimeout(done, 50));
  }
  throw new Error(`o box nao respondeu /health: ${output()}`);
}

/** O Chromium do navegador do coder nos testes: `AGENT_BOX_TEST_CHROMIUM`, o do sistema ou o que o `playwright install` deixou no cache. */
export function findChromium(): string {
  const cache = join(homedir(), ".cache", "ms-playwright");
  const installed = existsSync(cache)
    ? readdirSync(cache)
        .filter((name) => /^chromium-\d+$/.test(name))
        .flatMap((folder) => ["chrome-linux64", "chrome-linux"].map((arch) => join(cache, folder, arch, "chrome")))
    : [];
  const found = [process.env.AGENT_BOX_TEST_CHROMIUM, "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome", ...installed].find((path) => path !== undefined && existsSync(path));
  if (!found) throw new Error("Nenhum Chromium para o teste do navegador: instale o do sistema, defina AGENT_BOX_TEST_CHROMIUM ou rode `pnpm exec playwright install chromium`.");
  return found;
}

export interface StartBoxOptions {
  idleMs?: number;
  maxRuns?: number;
  chromium?: string;
  owner?: string;
  /** O JWKS do auth (ADR 0061): o box so aceita o que o auth assina. */
  authJwksUrl: string;
  /** Um volume que ja existe (o box que volta de uma pausa); `stop` nao o apaga. */
  root?: string;
}

export async function startBox(options: StartBoxOptions = {}): Promise<BoxProcess> {
  const owner = options.owner ?? BOX_OWNER;
  const root = options.root ?? mkdtempSync(join(tmpdir(), "box-e2e-"));
  const port = await freePort();
  let log = "";
  const child = spawn(process.execPath, ["--import", "tsx", "src/main.ts"], {
    cwd: BOX_DIR,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      AGENT_BOX_PORT: String(port),
      AGENT_BOX_HOST: "127.0.0.1",
      AGENT_BOX_OWNER_USER_ID: owner,
      AGENT_BOX_AUTH_JWKS_URL: options.authJwksUrl,
      WORKSPACE_ROOT: root,
      AGENT_BOX_ALLOW_HOST: "1",
      ...(options.idleMs ? { AGENT_BOX_IDLE_MS: String(options.idleMs) } : {}),
      ...(options.maxRuns ? { AGENT_BOX_MAX_RUNS: String(options.maxRuns) } : {}),
      ...(options.chromium ? { AGENT_BOX_CHROMIUM_PATH: options.chromium } : {}),
    },
  });
  child.stdout?.on("data", (chunk: Buffer) => {
    log += chunk.toString();
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    log += chunk.toString();
  });
  const base = `http://127.0.0.1:${port}`;
  try {
    await waitHealthy(base, child, () => log);
  } catch (error) {
    child.kill("SIGKILL");
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
  const kill = async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await exited(child);
  };
  return {
    url: base,
    root,
    owner,
    kill,
    async stop() {
      await kill();
      if (!options.root) rmSync(root, { recursive: true, force: true });
    },
  };
}

/** Uma chamada de ferramenta direto ao box (o que o teste faz fora do worker): so o corpo JSON-RPC e o Bearer. */
export async function callBoxTool(box: BoxProcess, token: string, name: string, args: Record<string, unknown>): Promise<{ isError: boolean; text: string }> {
  const response = await fetch(`${box.url}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const body = (await response.json()) as { result?: { content: { text?: string }[]; isError?: boolean } };
  return { isError: body.result?.isError === true, text: (body.result?.content ?? []).map((block) => block.text ?? "").join("") };
}
