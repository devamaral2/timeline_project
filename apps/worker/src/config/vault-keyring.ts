import type { LogSink } from "@repo/runtime";
import { loadVaultKeyring, VaultError, type VaultKeyring } from "@repo/vault/open";

/**
 * O chaveiro do worker, lido uma vez na subida. Sem a chave privada (ou com ela fora do formato) o worker sobe assim mesmo,
 * avisa, e nada do vault e aberto: as chaves salvas ficam em "conferindo" ate o par ser configurado.
 */
export function loadWorkerVaultKeyring(value: string | undefined, logger: LogSink): VaultKeyring | undefined {
  try {
    return loadVaultKeyring(value);
  } catch (error) {
    if (!(error instanceof VaultError)) throw error;
    logger.warn(`${error.message} O worker segue sem o vault: as chaves salvas nao sao conferidas.`);
    return undefined;
  }
}
