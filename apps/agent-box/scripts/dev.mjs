// `dev` do box do coder dentro do `pnpm dev` (turbo). O processo pai ja carregou o escopo padrao do 1Password; o box precisa do
// escopo `agent-box-runtime` (so o AGENT_RUN_TOKEN_SECRET, com que ele confere o token por execucao do worker), entao ele passa pelo
// carregador de novo, como o MCP.
//
// Sem o segredo, ou fora da faixa de portas, o box nao sobe, mas este processo sai com 0 para o turbo nao derrubar web, API, auth e
// worker por causa de um servico opcional: sem o box o papel coder roda como researcher.
//
// O box roda no host (nao ha container no `pnpm dev`): AGENT_BOX_ALLOW_HOST=1 liga as ferramentas, e o workspace fica numa pasta de
// `.data/` da worktree, longe do codigo. Um WORKSPACE_ROOT do ambiente vale mais.
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(appDir, "../..");
const loader = resolve(repoRoot, "scripts/onepassword/exec.mjs");

// A mesma faixa de `scripts/worktree/lib.sh`: o box de cada worktree escuta numa porta desta faixa.
const port = Number(process.env.AGENT_BOX_PORT || 3800);
if (!(port >= 3800 && port <= 3899)) {
  console.warn(
    `[agent-box] nao iniciou: AGENT_BOX_PORT=${process.env.AGENT_BOX_PORT} esta fora da faixa 3800-3899. Em uma worktree, rode ` +
      "pnpm worktree:provision; na principal, tire o AGENT_BOX_PORT do .env.local.",
  );
  process.exit(0);
}

// O escopo padrao do 1Password que o `pnpm dev` ja carregou traz o segredo quando ele existe. Sem ele, o `main.ts` sairia com erro,
// mas sob `tsx watch` esse erro nao encerra o processo (ele espera a proxima edicao): o box nao sobe daqui.
if (!process.env.AGENT_RUN_TOKEN_SECRET) {
  console.warn("[agent-box] nao iniciou: sem AGENT_RUN_TOKEN_SECRET (o segredo com que o worker assina o token por execucao); o papel coder roda como researcher.");
  process.exit(0);
}

const workspaceRoot = process.env.WORKSPACE_ROOT || resolve(repoRoot, ".data/agent-box-workspace");
mkdirSync(workspaceRoot, { recursive: true });

const child = spawn(process.execPath, [loader, "tsx", "watch", "src/main.ts"], {
  cwd: appDir,
  stdio: "inherit",
  env: {
    ...process.env,
    ONEPASSWORD_SCOPE: "agent-box-runtime",
    AGENT_BOX_PORT: String(port),
    AGENT_BOX_ALLOW_HOST: process.env.AGENT_BOX_ALLOW_HOST || "1",
    WORKSPACE_ROOT: workspaceRoot,
  },
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}

child.on("exit", (code, signal) => {
  if (signal || code === 0) process.exit(code ?? 0);
  console.warn(
    "[agent-box] nao iniciou (sem AGENT_RUN_TOKEN_SECRET, talvez); web, API, auth e worker seguem, e o papel coder roda como researcher. Veja o erro acima e o `pnpm secrets:check` com o escopo agent-box-runtime (docs/runbook/onepassword.md).",
  );
  process.exit(0);
});
