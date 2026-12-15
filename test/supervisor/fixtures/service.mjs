// Um servico de mentira para o teste do supervisor. Uso: service.mjs <nome> <comportamento> [ms] [codigo]
//   forever          fica de pe e sai com 0 ao receber SIGTERM/SIGINT (depois de `ms`)
//   exit             sai sozinho depois de `ms` com `codigo`
//   deaf             ignora SIGTERM e SIGINT
//   crash-on-term    ao receber SIGTERM sai com codigo 3
import { appendFileSync } from "node:fs";

const [name, behavior, ms = "0", code = "0"] = process.argv.slice(2);
const trail = process.env.TRAIL_FILE;
// O rastro antes da saida: quem espera a linha na saida ja a encontra no arquivo.
const note = (line) => {
  if (trail) appendFileSync(trail, `${name} ${line}\n`);
  console.log(`[${name}] ${line}`);
};
note(`start pid=${process.pid}`);

if (behavior === "exit") {
  setTimeout(() => {
    note(`exit ${code}`);
    process.exit(Number(code));
  }, Number(ms));
}
else if (behavior === "deaf") {
  process.on("SIGTERM", () => note("sigterm ignorado"));
  process.on("SIGINT", () => note("sigint ignorado"));
  setInterval(() => {}, 1000);
} else {
  const stop = (signal) => {
    note(`${signal}`);
    setTimeout(() => process.exit(behavior === "crash-on-term" ? 3 : 0), Number(ms));
  };
  process.on("SIGTERM", () => stop("SIGTERM"));
  process.on("SIGINT", () => stop("SIGINT"));
  setInterval(() => {}, 1000);
}
