import { constants } from "node:os";
import { withoutAccess } from "./access.mjs";

/**
 * Ambiente do processo filho do carregador. Com `ONEPASSWORD_SCOPE` (os contratos de runtime e de build: api, auth, worker,
 * transcriber) o filho ja recebeu o que o scope pede, e nenhum par de acesso, que abre um Environment inteiro, e
 * dele: ficaria no ambiente do app e de cada script de dependencia. Sem scope (`pnpm dev`, `pnpm secrets:exec`) os pares
 * continuam, porque os carregadores aninhados (o provisionamento da worktree, scripts/pipeline) precisam deles; no `pnpm dev`
 * quem os tira de cada app e o `service.mjs`.
 *
 * Nao e isolamento: o carregador segue com o token no proprio ambiente, legivel em /proc/<pid>/environ por um processo do
 * mesmo usuario. Tira os pares do alcance de um dump de ambiente ou de uma dependencia que le process.env.
 *
 * O scope vem do ambiente do PROPRIO carregador, nao de `env`: loadOnePasswordEnvironment() o remove do ambiente que devolve.
 */
export function childEnv(env, scope = process.env.ONEPASSWORD_SCOPE) {
  return scope ? withoutAccess(env) : env;
}

/**
 * Sai como o filho do carregador saiu: o mesmo codigo, ou o mesmo sinal. O carregador escuta SIGTERM e SIGINT para os
 * repassar, entao solta os ouvintes antes de se matar; e nos containers ele e o processo 1, que o proprio sinal nao mata:
 * ai sai com 128 + o numero do sinal, como um shell. Sem isso um app morto pelo OOM sairia com codigo 0 ("Completed").
 */
export function exitLike(code, signal) {
  if (!signal) process.exit(code ?? 1);
  process.removeAllListeners(signal);
  process.kill(process.pid, signal);
  setTimeout(() => process.exit(128 + (constants.signals[signal] ?? 0)), 100);
}
