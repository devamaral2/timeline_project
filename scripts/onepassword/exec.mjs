import { spawn } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { childEnv } from "./child-env.mjs";
import { loadOnePasswordEnvironment } from "./loader.mjs";

const argv = process.argv.slice(2);
if (argv[0] === "--") argv.shift();
const [command, ...args] = argv;
if (!command) {
  console.error("Uso: pnpm secrets:exec -- <comando> [args...]");
  process.exit(2);
}

try {
  // O scope e lido antes: o carregador o tira do ambiente que devolve.
  const scope = process.env.ONEPASSWORD_SCOPE;
  const { env } = await loadOnePasswordEnvironment();
  const child = spawn(command, args, { env: childEnv(env, scope), stdio: "inherit" });

  const forward = (signal) => child.kill(signal);
  process.on("SIGINT", () => forward("SIGINT"));
  process.on("SIGTERM", () => forward("SIGTERM"));

  child.on("error", (cause) => {
    console.error(`[1Password] não foi possível iniciar '${command}': ${cause.message}`);
    process.exit(1);
  });
  child.on("exit", (code, signal) => {
    if (signal) process.kill(process.pid, signal);
    else process.exit(code ?? 1);
  });
} catch (cause) {
  console.error(cause instanceof Error ? cause.message : `[1Password] ${cause}`);
  reportMissing(cause?.missing);
  process.exit(1);
}

/**
 * No Kubernetes, o deploy nao le o log do container: le a mensagem de termino. Nela vao so os nomes das variaveis que faltam.
 * Fora dele o arquivo nao existe e nada e criado.
 */
function reportMissing(names) {
  const file = process.env.BRAID_TERMINATION_LOG ?? "/dev/termination-log";
  if (!names?.length || !existsSync(file)) return;
  try {
    writeFileSync(file, `variaveis ausentes: ${names.join(", ")}\n`);
  } catch {
    // So o aviso do deploy perde o nome.
  }
}
