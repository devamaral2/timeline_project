import type { LogSink } from "@repo/runtime";
import { loadVaultKeyring, VaultError, type VaultKeyring } from "@repo/vault/open";

/**
 * O chaveiro do worker, lido uma vez na subida. A privada (`VAULT_PRIVATE_KEY`, `vN:<chave>`, ou `atual,anterior` durante uma
 * troca) **sai do ambiente** aqui: depois disto so o chaveiro a tem, e nenhum processo filho a herda. Sem ela (ou com ela fora
 * do formato) o worker sobe assim mesmo, avisa, e as chaves salvas ficam em "conferindo" ate o par ser configurado.
 */
export function takeVaultKeyring(source: Record<string, string | undefined>, logger: LogSink): VaultKeyring | undefined {
  const value = source.VAULT_PRIVATE_KEY;
  delete source.VAULT_PRIVATE_KEY;
  try {
    return loadVaultKeyring(value);
  } catch (error) {
    if (!(error instanceof VaultError)) throw error;
    logger.warn(`${error.message} O worker segue sem o vault: as chaves salvas nao sao conferidas.`);
    return undefined;
  }
}
