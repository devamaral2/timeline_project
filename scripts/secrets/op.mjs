/**
 * O que o `secrets:push` e o `vault:setup` partilham para falar com o `op` no computador do dono: sempre com a aprovacao no
 * aplicativo do 1Password, e nenhum erro repete o que o `op` trouxe na saida.
 */
import { spawnSync } from "node:child_process";

const MIN_OP = [2, 42, 0];

/** Uma parada esperada: a mensagem e mostrada como esta, e por isso nunca leva um valor. */
export class Stop extends Error {
  constructor(message, status = 1) {
    super(message);
    this.status = status;
  }
}

export function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: "utf8", ...options });
  if (result.error) throw new Stop(`não consegui rodar \`${command}\` (${result.error.code ?? result.error.name}).`);
  return result;
}

export function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    // A mensagem do JSON.parse repete um trecho do texto, que pode ser um valor.
    return undefined;
  }
}

/** O `op` so com o aplicativo do 1Password: um token de conta de servico, o Connect ou uma sessao do terminal nao pedem aprovacao. */
export function opEnvironment() {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !/^OP_(SERVICE_ACCOUNT_TOKEN|CONNECT_HOST|CONNECT_TOKEN|SESSION.*)$/.test(name)),
  );
  return { ...env, OP_BIOMETRIC_UNLOCK_ENABLED: "true" };
}

export function checkOpVersion(env) {
  const version = run("op", ["--version"], { env }).stdout?.trim() ?? "";
  const parts = version.match(/^(\d+)\.(\d+)\.(\d+)/)?.slice(1).map(Number);
  const older = !parts || MIN_OP.reduce((order, minimum, index) => order || Math.sign(parts[index] - minimum), 0) < 0;
  if (older) {
    throw new Stop(
      `o \`op\` daqui é ${version || "de versão desconhecida"} e este comando precisa da ${MIN_OP.join(".")} ou mais nova. Atualize o 1Password CLI (https://www.1password.dev/cli/get-started) e rode de novo.`,
    );
  }
}
