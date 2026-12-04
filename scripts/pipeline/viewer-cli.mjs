// Processo do painel do pipeline. Iniciado pelo pipeline (viewer-launch.mjs), sobe o viewer.mjs e se encerra
// sozinho depois de um tempo ocioso: sem cliente conectado e sem execucao em andamento.
//
// Uso: node viewer-cli.mjs --state-dir <pasta braid-pipeline> --port <porta> [--idle-minutes <n>]

import { startViewer } from "./viewer.mjs";

function parse(args) {
  const options = { stateDir: "", port: 4747, idleMinutes: 30 };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--state-dir") options.stateDir = args[++i] ?? "";
    else if (args[i] === "--port") options.port = Number(args[++i]);
    else if (args[i] === "--idle-minutes") options.idleMinutes = Number(args[++i]);
    else throw new Error(`Argumento desconhecido: ${args[i]}`);
  }
  if (!options.stateDir) throw new Error("Falta --state-dir.");
  if (!Number.isInteger(options.port) || options.port < 0 || options.port > 65535) throw new Error("Porta invalida.");
  return options;
}

try {
  const options = parse(process.argv.slice(2));
  const viewer = await startViewer({
    stateDir: options.stateDir,
    port: options.port,
    idleMs: options.idleMinutes * 60 * 1000,
    onIdle: () => {
      console.log("Painel encerrado por ociosidade.");
      process.exit(0);
    },
  });
  console.log(`Painel do pipeline em http://127.0.0.1:${viewer.port}`);
} catch (error) {
  // Porta ocupada: ja ha um painel (ou outro programa) la; o pipeline confere pelo /api/health.
  if (error.code === "EADDRINUSE") process.exit(0);
  console.error(error.message);
  process.exit(1);
}
