import { existsSync, writeFileSync } from "node:fs";
import { ConfigError } from "./config";

/** Onde o Kubernetes le a mensagem de um container que terminou. */
const TERMINATION_LOG = "/dev/termination-log";

/**
 * Deixa na mensagem de termino do container o NOME das variaveis que impediram a subida, que o deploy poe no aviso dele sem ler
 * o log (#444). Nenhum valor e nenhum outro erro vao para la. Fora do Kubernetes o arquivo nao existe e nada e criado.
 */
export function reportStartFailure(error: unknown, file: string = TERMINATION_LOG): void {
  if (!(error instanceof ConfigError) || !existsSync(file)) return;
  try {
    writeFileSync(file, `variaveis ausentes ou invalidas: ${error.variables.join(", ")}\n`);
  } catch {
    // So o aviso do deploy perde o nome; a falha da subida segue no log.
  }
}
