// `pnpm eval:modelo [parte...] [--detector=nome]`: a avaliacao com o modelo de verdade (#456). As partes que chamam o modelo
// fazem chamadas pagas e precisam da FREE_MODEL_API_KEY; sem ela nada roda. O ambiente vem do carregador do projeto.
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const PARTS = /** @type {const} */ (["padroes", "rotulo", "roteador", "conferencia", "banco"]);
/** As que nao chamam modelo nenhum. */
const WITHOUT_MODEL = new Set(["padroes"]);
const USAGE = `Uso: pnpm eval:modelo [parte...] [--detector=nome]\nPartes: ${PARTS.join(", ")} (sem nenhuma, todas).`;

export const MISSING_KEY = [
  "A avaliacao precisa da FREE_MODEL_API_KEY (chave do OpenRouter) e usa o FREE_MODEL (o id do modelo), se houver, pelo",
  "carregador do projeto: guarde as duas no Environment worker_dev do 1Password (ou no antigo, enquanto o par",
  "WORKER_OP_SERVICE_ACCOUNT_TOKEN e WORKER_OP_ENVIRONMENT_ID nao existir). Nada foi executado.",
  "Sem a chave, da para rodar so a parte sem modelo: pnpm eval:modelo padroes",
].join("\n");

/** O que rodar, ou por que nao rodar. `env` e o ambiente ja carregado. */
export function planOf(argv, env) {
  const args = argv.filter((arg) => arg !== "--");
  const flags = args.filter((arg) => arg.startsWith("--"));
  const names = args.filter((arg) => !arg.startsWith("--"));
  const detector = flags.find((flag) => flag.startsWith("--detector="))?.slice("--detector=".length);
  const unknown = [...names.filter((name) => !PARTS.includes(name)), ...flags.filter((flag) => !flag.startsWith("--detector="))];
  if (unknown.length > 0) return { error: `Nao conheco: ${unknown.join(", ")}\n${USAGE}` };
  const parts = names.length === 0 ? [...PARTS] : PARTS.filter((part) => names.includes(part));
  if (parts.some((part) => !WITHOUT_MODEL.has(part)) && !env.FREE_MODEL_API_KEY?.trim()) return { error: MISSING_KEY };
  return { parts, ...(detector ? { detector } : {}) };
}

function main() {
  const plan = planOf(process.argv.slice(2), process.env);
  if (plan.error) {
    console.error(plan.error);
    process.exit(2);
  }
  const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
  const env = { ...process.env, EVAL_PARTS: plan.parts.join(","), ...(plan.detector ? { EVAL_DETECTOR: plan.detector } : {}) };
  const child = spawn("pnpm", ["exec", "vitest", "run", "--workspace", "vitest.eval.workspace.ts", "--disableConsoleIntercept"], { cwd: root, env, stdio: "inherit" });
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
  child.on("exit", (code) => process.exit(code ?? 1));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main();
