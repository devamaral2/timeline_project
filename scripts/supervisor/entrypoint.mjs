import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runSupervisor } from "./supervisor.mjs";

/**
 * O entrypoint do container da API (#350). Roda dentro do carregador do 1Password (`scripts/onepassword/exec.mjs`), que
 * repassa SIGTERM e SIGINT a este processo e herda a saida dele:
 *
 *   1. migra `app.db` e `agents.db`, nessa ordem, uma vez;
 *   2. sobe `apps/api` e `apps/worker` lado a lado;
 *   3. se um dos dois sair, para o outro e sai com erro; SIGTERM/SIGINT desligam os dois com graca.
 *
 * `SUPERVISOR_KILL_AFTER_MS` (padrao 25000, abaixo dos 30 s do Kubernetes) e o prazo do SIGKILL.
 */
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const node = process.execPath;

const killAfterMs = Number(process.env.SUPERVISOR_KILL_AFTER_MS ?? 25_000);
if (!Number.isFinite(killAfterMs) || killAfterMs <= 0) {
  console.error(`SUPERVISOR_KILL_AFTER_MS invalido: ${process.env.SUPERVISOR_KILL_AFTER_MS}`);
  process.exit(2);
}

const code = await runSupervisor({
  cwd: root,
  killAfterMs,
  steps: [{ name: "migrate", command: node, args: [join(root, "scripts/supervisor/migrate.cjs")] }],
  services: [
    { name: "api", command: node, args: [join(root, "apps/api/dist/main.js")] },
    { name: "worker", command: node, args: [join(root, "apps/worker/dist/main.js")] },
  ],
});
process.exit(code);
