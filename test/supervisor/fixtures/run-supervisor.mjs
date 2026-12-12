// Roda o runSupervisor real com servicos de mentira. Config em SUPERVISOR_FIXTURE (JSON): { steps, services, killAfterMs }.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runSupervisor } from "../../../scripts/supervisor/supervisor.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const service = join(here, "service.mjs");
const config = JSON.parse(process.env.SUPERVISOR_FIXTURE ?? "{}");
const spec = (entry) => ({ name: entry.name, command: process.execPath, args: [service, entry.name, ...entry.args] });

const code = await runSupervisor({
  steps: (config.steps ?? []).map(spec),
  services: (config.services ?? []).map(spec),
  killAfterMs: config.killAfterMs ?? 2000,
});
console.log(`[fixture] saiu com ${code}`);
process.exit(code);
