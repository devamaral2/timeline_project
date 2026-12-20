#!/usr/bin/env node
// Fumaca da imagem do box (ticket 417): sobe a imagem, abre uma pagina servida no proprio container com `browser_navigate`, tira o
// print, le o print com `read` (tem de voltar uma imagem), confere que duas execucoes nao dividem cookies e que o `release` mata o
// Chromium. Precisa do Docker, da imagem construida e do `@repo/runtime` compilado (`pnpm turbo run build --filter=@repo/runtime`).
//
//   docker build -f apps/agent-box/Dockerfile -t braid-agent-box:dev .
//   node apps/agent-box/scripts/smoke-image.mjs [imagem]
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const require = createRequire(import.meta.url);
const { signRunToken } = require("../../../packages/runtime/dist/run-token.js");

const image = process.argv[2] ?? "braid-agent-box:dev";
const name = `agent-box-smoke-${process.pid}`;
const secret = randomBytes(32).toString("hex");
const owner = "smoke";
let base = "";
const token = (runId, projectId) => signRunToken({ secret, userId: owner, runId, projectId, role: "coder", ttlMs: 3_600_000, now: Date.now() });
const docker = (...args) => execFileSync("docker", args, { encoding: "utf8" });
const browserProcesses = () => docker("top", name, "-o", "pid,args").split("\n").filter((line) => /chromium|playwright/.test(line)).length;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function call(runId, projectId, tool, args = {}) {
  const client = new Client({ name: "smoke", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token(runId, projectId)}` } } }));
  try {
    const result = await client.callTool({ name: tool, arguments: args });
    if (result.isError) throw new Error(`${tool}: ${result.content.map((block) => block.text ?? "").join("")}`);
    return result.content;
  } finally {
    await client.close();
  }
}
const textOf = (content) => content.map((block) => block.text ?? "").join("\n");
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) process.exitCode = 1;
};

docker("run", "-d", "--name", name, "-e", `AGENT_BOX_TOKEN_SECRET=${secret}`, "-e", `AGENT_BOX_OWNER_USER_ID=${owner}`, "--shm-size", "1g", "--cap-drop", "ALL", "--security-opt", "no-new-privileges:true", "-p", "127.0.0.1::3800", image, "node", "/app/apps/agent-box/dist/main.js");
try {
  // O Docker escolhe uma porta livre do host (a saida e `127.0.0.1:<porta>`).
  base = `http://127.0.0.1:${docker("port", name, "3800/tcp").trim().split("\n")[0].split(":").pop()}`;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (await fetch(`${base}/health`).then((response) => response.ok, () => false)) break;
    await sleep(200);
  }
  // A pagina local: o proprio /health do box, servido dentro do container.
  const page = "http://127.0.0.1:3800/health";
  await call("run-a", "proj-a", "browser_navigate", { url: page });
  const shot = textOf(await call("run-a", "proj-a", "browser_take_screenshot"));
  const saved = /\((\.browser\/page-[^)]+\.png)\)/.exec(shot)?.[1];
  check(saved !== undefined, `o print foi salvo na pasta do projeto (${saved})`);
  const seen = await call("run-a", "proj-a", "read", { path: saved });
  check(seen.some((block) => block.type === "image" && block.mimeType === "image/png"), "o `read` devolve o print como imagem");

  await call("run-a", "proj-a", "browser_evaluate", { function: "() => { document.cookie = 'k=a'; return 1; }" });
  await call("run-b", "proj-b", "browser_navigate", { url: page });
  const cookieOfB = textOf(await call("run-b", "proj-b", "browser_evaluate", { function: "() => document.cookie" }));
  check(!cookieOfB.includes("k=a"), "outra execucao, outro projeto, nao ve o cookie");

  check(browserProcesses() > 0, "o navegador esta no ar durante a execucao");
  for (const [runId, projectId] of [["run-a", "proj-a"], ["run-b", "proj-b"]]) {
    await fetch(`${base}/v1/runs/self/release`, { method: "POST", headers: { authorization: `Bearer ${token(runId, projectId)}` } });
  }
  await sleep(3000);
  check(browserProcesses() === 0, "o release mata o navegador (Chromium incluido)");
} finally {
  docker("rm", "-f", name);
}
