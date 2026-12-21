import { SqliteVaultKeyStore } from "@repo/domain/persistence";
import type { LogSink } from "@repo/runtime";
import type { SqliteDatabase } from "@repo/sqlite";
import type { VaultKeyring } from "@repo/vault/open";
import type { WorkerContext } from "../runtime/worker-runtime";
import { createHttpKeyChecker, type VaultKeyChecker } from "./vault-key-check/key-checker";
import { createVaultKeyCheckFeature } from "./vault-key-check/vault-key-check";

export interface DomainContextOptions {
  /** O `app.db`, aberto ja migrado. */
  database: SqliteDatabase;
  logger: LogSink;
  /** O vault (ADR 0066). Sem `keyring` (a chave privada nao esta configurada), nenhuma chave e conferida. */
  vault?: { keyring?: VaultKeyring; checker?: VaultKeyChecker; pollMs?: number; clock?: () => Date; onAccepted?: (userId: string) => Promise<unknown> };
}

/**
 * O contexto `domain`: jobs deterministicos do produto, sem IA, sobre `packages/domain` e o `app.db`. Uma pasta por
 * feature. Hoje, a conferencia das chaves do vault (`vault-key-check/`).
 */
export function createDomainContext({ database, logger, vault }: DomainContextOptions): WorkerContext {
  if (!vault?.keyring) return { name: "domain", features: [] };
  return {
    name: "domain",
    features: [
      createVaultKeyCheckFeature({
        store: new SqliteVaultKeyStore(database),
        keyring: vault.keyring,
        checker: vault.checker ?? createHttpKeyChecker(),
        logger,
        pollMs: vault.pollMs,
        clock: vault.clock,
        onAccepted: vault.onAccepted,
      }),
    ],
  };
}
