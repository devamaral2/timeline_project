// `dev` do MCP dentro do `pnpm dev` (turbo). O MCP nao guarda segredo: so ouve na propria maquina e fala com o auth
// (`AUTH_SERVICE_URL`), que valida a credencial (#470). Se ele nao subir, este processo sai com 0 para o turbo nao derrubar
// web, API e auth por causa de um servico opcional.
import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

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

const child = spawn("tsx", ["watch", "src/main.ts"], {
  cwd: appDir,
  stdio: "inherit",
  env: {
    ...process.env,
    // So a maquina alcanca o MCP: o auth o chama por 127.0.0.1 (#470).
    MCP_HOST: process.env.MCP_HOST ?? "127.0.0.1",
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
