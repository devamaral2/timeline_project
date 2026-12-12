// `dev` do MCP dentro do `pnpm dev` (turbo). O processo pai ja carregou o escopo
// padrao do 1Password; o MCP precisa do escopo `mcp-runtime` (MCP_TOKEN,
// MCP_OWNER_USER_ID), entao ele passa pelo carregador de novo.
//
// Se o escopo estiver incompleto o MCP nao sobe, mas este processo sai com 0
// para o turbo nao derrubar web, API e auth por causa de um servico opcional.
import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const loader = resolve(appDir, "../../scripts/onepassword/exec.mjs");

// A mesma faixa de `scripts/worktree/lib.sh`: o MCP de cada worktree escuta numa porta desta faixa.
const port = Number(process.env.MCP_PORT || 3900);
if (!(port >= 3900 && port <= 3999)) {
  console.warn(
    `[mcp] nao iniciou: MCP_PORT=${process.env.MCP_PORT} esta fora da faixa 3900-3999. Em uma worktree, rode ` +
      "pnpm worktree:provision; na principal, tire o MCP_PORT do .env.local.",
  );
  process.exit(0);
}

const child = spawn(process.execPath, [loader, "tsx", "watch", "src/main.ts"], {
  cwd: appDir,
  stdio: "inherit",
  env: {
    ...process.env,
    ONEPASSWORD_SCOPE: "mcp-runtime",
    // Escuta em todas as interfaces, como sempre (o Bearer protege). Nenhum container precisa mais alcancar o host: pode virar loopback.
    MCP_HOST: process.env.MCP_HOST ?? "0.0.0.0",
  },
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}

child.on("exit", (code, signal) => {
  if (signal || code === 0) process.exit(code ?? 0);
  console.warn(
    "[mcp] nao iniciou; web, API e auth seguem. Veja o erro acima e o `pnpm secrets:check` com o escopo mcp-runtime (docs/runbook/onepassword.md).",
  );
  process.exit(0);
});
