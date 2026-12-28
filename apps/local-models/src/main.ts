import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { MACHINE_ID_PATTERN } from "@repo/contracts";
import { defaultRoot, foldersAt, readJson, writePrivate } from "./files";
import { GatewayError, gatewayAddress, pairMachine } from "./gateway";
import { machineName } from "./machine-name";
import { type Config, serve, UnpairedError } from "./service";

declare const __VERSION__: string;

/** O systemd nao religa o programa que sai com este codigo: a chave dele nao vale mais (`RestartPreventExitStatus` no `install.sh`). */
const UNPAIRED = 77;

async function pair(address: string, code: string): Promise<void> {
  const folders = foldersAt(defaultRoot());
  const gateway = gatewayAddress(address);
  const before = await readJson<Config>(folders.config);
  // O mesmo computador ligado de novo continua sendo o mesmo na lista da pessoa.
  const machineId = before && MACHINE_ID_PATTERN.test(before.machineId) ? before.machineId : randomUUID();
  const name = machineName();
  const key = await pairMachine(gateway, { code, machineId, name });
  await writePrivate(folders.config, { gateway, key, machineId, name } satisfies Config);
  // A contagem dos pedidos e de cada conta e recomeca com ela.
  await rm(folders.state, { force: true });
  console.log(`Este computador entrou na sua conta como "${name}".`);
}

async function run(): Promise<void> {
  const folders = foldersAt(defaultRoot());
  const config = await readJson<Config>(folders.config);
  if (!config) throw new UnpairedError("este computador ainda não foi ligado a uma conta");
  const stop = new AbortController();
  for (const name of ["SIGTERM", "SIGINT"] as const) process.once(name, () => stop.abort());
  console.log(`Candeia Modelos ${__VERSION__} ligado como "${config.name}".`);
  await serve(folders, config, { version: __VERSION__, signal: stop.signal });
}

async function main([command, ...args]: string[]): Promise<void> {
  if (command === "run") return run();
  const [gateway, code] = args;
  if (command === "pair" && gateway && code) return pair(gateway, code);
  throw new Error("uso: candeia-modelos pair <servidor> <código> | run");
}

main(process.argv.slice(2)).then(
  () => process.exit(0),
  (error: Error) => {
    const refused = error instanceof GatewayError && error.status === 401;
    console.error(refused ? "O código não vale mais. Peça outro na tela de modelos do Candeia e rode o comando de novo." : `Candeia Modelos parou: ${error.message}`);
    process.exit(error instanceof UnpairedError ? UNPAIRED : 1);
  },
);
