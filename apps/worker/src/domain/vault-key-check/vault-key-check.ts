import type { DueVaultKey, VaultKeyStore } from "@repo/domain";
import type { LogSink } from "@repo/runtime";
import { openSecret, VaultError, type VaultKeyring } from "@repo/vault/open";
import type { WorkerFeature } from "../../runtime/worker-runtime";
import type { VaultCheckResult, VaultKeyChecker } from "./key-checker";

/** As esperas entre uma conferencia sem resposta e a seguinte. Depois da ultima, o worker desiste e a tela pode dizer. */
export const VAULT_CHECK_RETRY_DELAYS_MS: readonly number[] = [5_000, 30_000, 120_000];
export const MAX_VAULT_CHECK_ATTEMPTS = VAULT_CHECK_RETRY_DELAYS_MS.length + 1;
/** A fila e a propria tabela: a pessoa espera a resposta em segundos. */
export const VAULT_CHECK_POLL_MS = 1_000;
/** Uma conferencia reservada so volta a fila depois disto (o processo caiu no meio dela). */
const CLAIM_LEASE_MS = 60_000;
/** Em paralelo: um servico lento nao segura a chave dos outros. */
const BATCH = 8;

export interface VaultKeyCheckOptions {
  store: VaultKeyStore;
  keyring: VaultKeyring;
  checker: VaultKeyChecker;
  logger: LogSink;
  /** Uma chave da pessoa passou a valer (a primeira de um provedor vira o modelo padrao dela, spec #434). */
  onAccepted?: (userId: string) => Promise<unknown>;
  pollMs?: number;
  clock?: () => Date;
}

/** Uma rodada: confere o que venceu. O valor aberto vive so dentro dela e nunca vai para log, erro ou banco. */
export async function checkDueVaultKeys({ store, keyring, checker, logger, onAccepted, clock = () => new Date() }: VaultKeyCheckOptions): Promise<void> {
  const now = clock();
  const due = await store.claimDue({ now, leaseUntil: new Date(now.getTime() + CLAIM_LEASE_MS), limit: BATCH });

  const resultOf = async (key: DueVaultKey): Promise<VaultCheckResult> => {
    try {
      // A pessoa e o nome sao os da linha: um texto cifrado copiado de outra pessoa nao abre.
      return await checker.check(key.name, openSecret(keyring, { userId: key.userId, name: key.name }, key), key.userId);
    } catch (error) {
      // So o codigo e a versao: a mensagem de um erro desconhecido nao entra no log.
      const code = error instanceof VaultError ? error.code : "unexpected";
      logger.error(`vault: a chave ${key.name} nao pode ser conferida (${code}, versao ${key.keyVersion} do par)`);
      return "unreachable";
    }
  };

  await Promise.all(
    due.map(async (key) => {
      // Passou do teto sem resposta gravada (o processo caiu durante a ultima tentativa): nao tenta para sempre.
      if (key.attempts > MAX_VAULT_CHECK_ATTEMPTS) return store.postpone(key.id, null);
      const result = await resultOf(key);
      if (result === "accepted") {
        await store.accept(key.id, clock());
        // A chave ja vale: o que vem depois nao a devolve a fila, e quem le o padrao cobre o que falhar aqui.
        await onAccepted?.(key.userId).catch((error: unknown) =>
          logger.warn(`vault: o padrao da pessoa nao foi gravado: ${error instanceof Error ? error.message : String(error)}`),
        );
        return;
      }
      if (result === "refused") return store.refuse(key.id, clock());
      // A tela ja pode dizer: quem corrige o cadastro da API personalizada devolve a chave a fila (`SqliteCustomProviderStore`).
      if (result === "unusable") return store.postpone(key.id, null);
      const delay = key.attempts < MAX_VAULT_CHECK_ATTEMPTS ? VAULT_CHECK_RETRY_DELAYS_MS[key.attempts - 1] : undefined;
      return store.postpone(key.id, delay === undefined ? null : new Date(clock().getTime() + delay));
    }),
  );
}

/** A conferencia das chaves do vault (ADR 0066): o job deterministico que le a fila do `app.db`. */
export function createVaultKeyCheckFeature(options: VaultKeyCheckOptions): WorkerFeature {
  let timer: ReturnType<typeof setInterval> | undefined;
  let ticking: Promise<void> | undefined;

  const tick = (): void => {
    ticking ??= checkDueVaultKeys(options)
      .catch((error: unknown) => options.logger.warn(`vault-key-check falhou: ${error instanceof Error ? error.message : String(error)}`))
      .finally(() => {
        ticking = undefined;
      });
  };

  return {
    name: "vault-key-check",
    start() {
      timer = setInterval(tick, options.pollMs ?? VAULT_CHECK_POLL_MS);
      tick();
    },
    async stop() {
      if (timer) clearInterval(timer);
      timer = undefined;
      await ticking;
    },
  };
}
