import { spawn } from "node:child_process";
import { withFileAccess } from "./access-file.mjs";
import { childEnv, exitLike } from "./child-env.mjs";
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
  const { env, warnings } = await loadOnePasswordEnvironment(withFileAccess(process.env));
  for (const warning of warnings) console.error(warning);
  const child = spawn(command, args, { env: childEnv(env, scope), stdio: "inherit" });

  const forward = (signal) => child.kill(signal);
  process.on("SIGINT", () => forward("SIGINT"));
  process.on("SIGTERM", () => forward("SIGTERM"));

  child.on("error", (cause) => {
    console.error(`[1Password] não foi possível iniciar '${command}': ${cause.message}`);
    process.exit(1);
  });
  child.on("exit", exitLike);
} catch (cause) {
  console.error(cause instanceof Error ? cause.message : `[1Password] ${cause}`);
  process.exit(1);
}
