import { existsSync } from "node:fs";
import { resolve } from "node:path";

/** A raiz do monorepo, a partir de `src` ou de `dist` do pacote. */
export const MONOREPO_ROOT = resolve(__dirname, "../../..");

/**
 * Carrega o `.env` da raiz do monorepo. O Fastify, ao contrario do Next, nao le
 * arquivos .env sozinho — e os apps compartilham o mesmo arquivo na raiz para nao duplicar segredos.
 *
 * A ordem e proposital: `process.loadEnvFile` NAO sobrescreve variaveis ja
 * definidas, entao carregar `.env.local` primeiro faz com que ele tenha
 * precedencia sobre `.env` — a mesma convencao do Next. O ambiente real do
 * shell continua ganhando de ambos.
 */
export function loadRootEnv(from: string = MONOREPO_ROOT): void {
  for (const fileName of [".env.local", ".env"]) {
    const path = resolve(from, fileName);
    if (existsSync(path)) process.loadEnvFile(path);
  }
}
