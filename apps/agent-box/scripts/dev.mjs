// `dev` do servico do agente dentro do `pnpm dev` (turbo). O processo pai ja carregou o escopo padrao do 1Password; o servico
// precisa do escopo `agent-service-runtime` (AGENT_SERVICE_TOKEN e as chaves dos provedores), entao ele passa pelo carregador
// de novo, como o MCP.
//
// Sem o token, ou fora da faixa de portas, o servico nao sobe, mas este processo sai com 0 para o turbo nao derrubar web, API,
// auth e worker por causa de um servico opcional: sem AGENT_SERVICE_URL o worker roda o agente nele mesmo.
import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const loader = resolve(appDir, "../../scripts/onepassword/exec.mjs");

// A mesma faixa de `scripts/worktree/lib.sh`: o servico de cada worktree escuta numa porta desta faixa.
const port = Number(process.env.AGENT_SERVICE_PORT || 3800);
if (!(port >= 3800 && port <= 3899)) {
  console.warn(
    `[agent-service] nao iniciou: AGENT_SERVICE_PORT=${process.env.AGENT_SERVICE_PORT} esta fora da faixa 3800-3899. Em uma worktree, rode ` +
      "pnpm worktree:provision; na principal, tire o AGENT_SERVICE_PORT do .env.local.",
  );
  process.exit(0);
}

const child = spawn(process.execPath, [loader, "tsx", "watch", "src/main.ts"], {
  cwd: appDir,
  stdio: "inherit",
  env: {
    ...process.env,
    ONEPASSWORD_SCOPE: "agent-service-runtime",
    AGENT_SERVICE_PORT: String(port),
    // O MCP da mesma worktree (ADR 0053): de onde vem a capability `app`. So e usada quando o worker tem o AGENT_RUN_TOKEN_SECRET.
    BRAID_MCP_URL: process.env.BRAID_MCP_URL || `http://127.0.0.1:${process.env.MCP_PORT || 3900}/mcp`,
  },
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}

child.on("exit", (code, signal) => {
  if (signal || code === 0) process.exit(code ?? 0);
  console.warn(
    "[agent-service] nao iniciou (sem AGENT_SERVICE_TOKEN, talvez); web, API, auth e worker seguem, e o worker roda o agente nele mesmo. Veja o erro acima e o `pnpm secrets:check` com o escopo agent-service-runtime (docs/runbook/onepassword.md).",
  );
  process.exit(0);
});
