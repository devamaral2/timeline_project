import type { VaultKeyStore, VaultVersionCount } from "@repo/domain";
import type { LogSink } from "@repo/runtime";
import { resealSecret, VaultError, type VaultKeyring } from "@repo/vault/open";
import type { WorkerFeature } from "../../runtime/worker-runtime";

/**
 * A troca do par do vault (spec #435, ADR 0066). Com a versao atual e a anterior em `VAULT_PRIVATE_KEY`, o que esta na anterior
 * e recifrado para a atual, e o log diz quando a anterior pode sair. Nao guarda progresso: o que falta e o que ainda esta na
 * versao anterior, e por isso continua de onde parou depois de um reinicio. O log leva so contagem e versao.
 */

/** Repete enquanto a troca durar: ate a API publicar a publica nova, o que se salva ainda chega na versao anterior. */
export const VAULT_RESEAL_INTERVAL_MS = 60_000;
const BATCH = 100;

export type VaultResealStore = Pick<VaultKeyStore, "versionCounts" | "listByKeyVersion" | "replaceSealed">;

export interface VaultResealOptions {
  store: VaultResealStore;
  keyring: VaultKeyring;
  logger: LogSink;
  intervalMs?: number;
  batch?: number;
}

export interface VaultResealResult {
  /** A versao anterior do chaveiro; `undefined` fora de uma troca. */
  previousVersion?: number;
  /** Linhas recifradas nesta rodada. */
  resealed: number;
  /** Linhas da versao anterior que a chave dela nao abriu nesta rodada. */
  unopenable: number;
  /** As linhas que ha em cada versao, depois da rodada. */
  counts: VaultVersionCount[];
}

/** Uma rodada: passa pelas linhas da versao anterior uma vez. `stopped` a interrompe entre duas linhas. */
async function resealPass({ store, keyring, batch = BATCH }: VaultResealOptions, stopped: () => boolean): Promise<VaultResealResult> {
  const previousVersion = [...keyring.keys.keys()].find((version) => version !== keyring.currentVersion);
  let resealed = 0;
  let unopenable = 0;
  if (previousVersion !== undefined) {
    let afterId: string | undefined;
    while (!stopped()) {
      const rows = await store.listByKeyVersion({ keyVersion: previousVersion, afterId, limit: batch });
      if (rows.length === 0) break;
      for (const row of rows) {
        if (stopped()) break;
        afterId = row.id;
        try {
          // A pessoa e o nome sao os da linha, como em toda abertura.
          const sealed = resealSecret(keyring, { userId: row.userId, name: row.name }, row);
          if (await store.replaceSealed(row, sealed)) resealed += 1;
        } catch (error) {
          if (!(error instanceof VaultError)) throw error;
          unopenable += 1;
        }
      }
      // Cada linha e uma conta de curva no laco de eventos: entre os lotes, o resto do worker anda.
      await new Promise((resolve) => setImmediate(resolve));
    }
  }
  return { previousVersion, resealed, unopenable, counts: await store.versionCounts() };
}

/** O que a rodada tem a dizer sobre a troca em andamento; nada fora dela. */
function swapReport(keyring: VaultKeyring, { previousVersion, resealed, unopenable, counts }: VaultResealResult): string | undefined {
  if (previousVersion === undefined) return undefined;
  const current = `v${keyring.currentVersion}`;
  const previous = `v${previousVersion}`;
  const remaining = counts.find((count) => count.keyVersion === previousVersion)?.rows ?? 0;
  let verdict = `A ${previous} ainda nao pode sair.`;
  if (remaining === 0) verdict = `A ${previous} pode sair de VAULT_PRIVATE_KEY assim que a API cifrar com a ${current} (VAULT_PUBLIC_KEY).`;
  else if (unopenable > 0) verdict = `${unopenable} nao abrem com a chave da ${previous} configurada: ela ainda nao pode sair.`;
  return (
    `vault: troca do par (atual ${current}, anterior ${previous}): ${resealed} linha(s) recifrada(s) nesta rodada, ` +
    `${remaining} ainda usam a ${previous}. ${verdict}`
  );
}

/** As linhas de versoes que o chaveiro nao tem: nenhuma delas abre (um banco restaurado, ou a anterior retirada cedo). */
function unavailableReport(keyring: VaultKeyring, { counts }: VaultResealResult): string[] {
  return counts
    .filter((count) => !keyring.keys.has(count.keyVersion))
    .map(
      ({ keyVersion, rows }) =>
        `vault: ${rows} linha(s) usam a versao ${keyVersion} do par, que este worker nao tem: elas nao abrem. ` +
        `Ponha a privada da v${keyVersion} em VAULT_PRIVATE_KEY (atual,anterior), ou as pessoas salvam as chaves de novo.`,
    );
}

interface VaultResealReport {
  swap?: string;
  unavailable: string[];
}

const reportOf = (keyring: VaultKeyring, result: VaultResealResult): VaultResealReport => ({
  swap: swapReport(keyring, result),
  unavailable: unavailableReport(keyring, result),
});

function say(logger: LogSink, { swap, unavailable }: VaultResealReport): void {
  if (swap) logger.warn(swap);
  for (const line of unavailable) logger.error(line);
}

/** Uma rodada e o que ela diz. */
export async function resealVaultKeys(options: VaultResealOptions, stopped: () => boolean = () => false): Promise<VaultResealResult> {
  const result = await resealPass(options, stopped);
  say(options.logger, reportOf(options.keyring, result));
  return result;
}

/** O job da recifragem: uma rodada na subida e uma a cada intervalo. Sem novidade, nao repete o que ja disse. */
export function createVaultResealFeature(options: VaultResealOptions): WorkerFeature {
  let timer: ReturnType<typeof setInterval> | undefined;
  let ticking: Promise<void> | undefined;
  let stopped = false;
  let said: string | undefined;

  const round = async (): Promise<void> => {
    const result = await resealPass(options, () => stopped);
    if (stopped) return;
    // A novidade e o que se diria sem contar o que esta rodada fez: uma chave salva na versao atual nao e uma.
    const state = JSON.stringify(reportOf(options.keyring, { ...result, resealed: 0 }));
    if (result.resealed === 0 && state === said) return;
    said = state;
    say(options.logger, reportOf(options.keyring, result));
  };

  const tick = (): void => {
    ticking ??= round()
      .catch((error: unknown) => options.logger.warn(`vault-reseal falhou: ${error instanceof Error ? error.message : String(error)}`))
      .finally(() => {
        ticking = undefined;
      });
  };

  return {
    name: "vault-reseal",
    start() {
      stopped = false;
      timer = setInterval(tick, options.intervalMs ?? VAULT_RESEAL_INTERVAL_MS);
      tick();
    },
    async stop() {
      stopped = true;
      if (timer) clearInterval(timer);
      timer = undefined;
      await ticking;
    },
  };
}
