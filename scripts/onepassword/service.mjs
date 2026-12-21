// `node scripts/onepassword/service.mjs <servico> <comando> [args...]`: sobe o `dev` de um app so com o ambiente dele.
import { spawn } from "node:child_process";
import { exitLike } from "./child-env.mjs";
import { serviceEnv } from "./services.mjs";

const [service, command, ...args] = process.argv.slice(2);
if (!command) {
  console.error("Uso: node scripts/onepassword/service.mjs <servico> <comando> [args...]");
  process.exit(2);
}

const child = spawn(command, args, { env: serviceEnv(service, process.env), stdio: "inherit" });
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("error", (cause) => {
  console.error(`[1Password] não foi possível iniciar '${command}': ${cause.message}`);
  process.exit(1);
});
child.on("exit", exitLike);
