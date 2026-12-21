/**
 * `pnpm vault:keygen [--version N] [--out arquivo]`: gera um par do vault, mostra a chave publica e grava a privada num
 * arquivo novo, legivel so pelo dono, fora de qualquer repositorio git. A privada nunca vai para a tela.
 */
import { chmodSync, existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { generateVaultKeyPair } from "./keygen";

/** O erro que se mostra inteiro a quem rodou o comando. */
class Refusal extends Error {}

/** A pasta, ou uma acima dela, tem um `.git`. A parte que ainda nao existe conta pela primeira que existe. */
function insideGitRepository(directory: string): boolean {
  let existing = directory;
  while (!existsSync(existing)) existing = dirname(existing);
  for (let current = realpathSync(existing); ; current = dirname(current)) {
    if (existsSync(join(current, ".git"))) return true;
    if (current === dirname(current)) return false;
  }
}

function writePrivateKey(path: string, privateKey: string): void {
  if (insideGitRepository(dirname(path))) {
    throw new Refusal(`${path} fica dentro de um repositorio git. Escolha com --out um arquivo fora dele.`);
  }
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  try {
    // `wx` falha se o nome ja existe, tambem quando e um link: nada e sobrescrito.
    writeFileSync(path, `${privateKey}\n`, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    throw new Refusal(`${path} ja existe e nada foi gravado. Use outro --out ou outra --version.`);
  }
  // A mascara do processo (umask) pode ter tirado a leitura do dono.
  chmodSync(path, 0o600);
}

function main(argv: string[]): void {
  const { values } = parseArgs({
    // O `--` que o pnpm repassa nao e argumento.
    args: argv.filter((argument) => argument !== "--"),
    options: { version: { type: "string", default: "1" }, out: { type: "string" } },
  });
  const version = Number(values.version);
  const pair = generateVaultKeyPair(version);
  const path = resolve(values.out ?? join(homedir(), ".braid", "vault", `vault-private-v${version}.key`));
  writePrivateKey(path, pair.privateKey);
  process.stdout.write(
    [
      `VAULT_PUBLIC_KEY=${pair.publicKey}`,
      `A chave privada (VAULT_PRIVATE_KEY) esta em ${path}, legivel so por voce. Ela vai so para o worker.`,
      `Guardada a chave no cofre, apague ${basename(path)}.`,
      "",
    ].join("\n"),
  );
}

try {
  main(process.argv.slice(2));
} catch (error) {
  // Nenhuma destas mensagens leva a chave: sao as daqui, as do parseArgs e as do sistema de arquivos.
  process.stderr.write(`vault:keygen: ${error instanceof Error ? error.message : "falhou"}\n`);
  process.exitCode = 1;
}
