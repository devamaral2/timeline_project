// `dev` do MCP dentro do `pnpm dev` (turbo). O ambiente ja vem filtrado para ele (`scripts/onepassword/service.mjs mcp`), so
// com o que o escopo `mcp-runtime` pede: o MCP nao le o 1Password de novo nem recebe um par de acesso.
//
// Se o escopo estiver incompleto o MCP nao sobe, mas este processo sai com 0
// para o turbo nao derrubar web, API e auth por causa de um servico opcional.
import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { scopeKeys } from "../../../scripts/onepassword/loader.mjs";

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// A mesma faixa de `scripts/worktree/lib.sh`: o MCP de cada worktree escuta numa porta desta faixa.
const port = Number(process.env.MCP_PORT || 3900);
if (!(port >= 3900 && port <= 3999)) {
  console.warn(
    `[mcp] nao iniciou: MCP_PORT=${process.env.MCP_PORT} esta fora da faixa 3900-3999. Em uma worktree, rode ` +
      "pnpm worktree:provision; na principal, tire o MCP_PORT do .env.local.",
  );
  process.exit(0);
}

const missing = scopeKeys("mcp-runtime").required.filter((name) => !process.env[name]);
if (missing.length > 0) {
  console.warn(
    `[mcp] nao iniciou: falta ${missing.join(", ")}; web, API e auth seguem. Veja o \`pnpm secrets:check\` (docs/runbook/onepassword.md).`,
  );
  process.exit(0);
}

const child = spawn("tsx", ["watch", "src/main.ts"], {
  cwd: appDir,
  stdio: "inherit",
  env: {
    ...process.env,
    // Escuta em todas as interfaces, como sempre (o Bearer protege). Nenhum container precisa mais alcancar o host: pode virar loopback.
    MCP_HOST: process.env.MCP_HOST ?? "0.0.0.0",
  },
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}

child.on("exit", (code, signal) => {
  if (signal || code === 0) process.exit(code ?? 0);
  console.warn("[mcp] nao iniciou; web, API e auth seguem. Veja o erro acima.");
  process.exit(0);
});
