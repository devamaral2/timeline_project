import {
  isVaultKeyName,
  VAULT_KEY_MAX_LENGTH,
  VAULT_KEY_MIN_LENGTH,
  VAULT_KEY_NAMES,
  VAULT_LAST_FOUR_MIN_LENGTH,
  VAULT_NOT_READY_CODE,
  type VaultDto,
  type VaultEntryDto,
  type VaultKeyDto,
  type VaultKeyName,
} from "@repo/contracts/vault";
import { saveVaultKeyInputSchema } from "@repo/contracts/schemas";
import type { VaultKeyRecord, VaultKeyStore } from "@repo/domain";
import { sealSecret, type VaultPublicKey } from "@repo/vault/seal";
import { BadRequestError, HttpError, NotFoundError, TooManyRequestsError } from "../../common/http-errors";

/** Quantas chaves uma pessoa grava por hora: o vault nao serve para testar chaves roubadas a partir do servidor. */
export const VAULT_SAVES_PER_HOUR = 10;
const HOUR_MS = 3_600_000;

/**
 * As chaves do vault (ADR 0066): a API cifra com a publica assim que recebe, grava e deixa a conferencia na fila (a propria
 * linha, que o worker le). Ela nunca abre o que gravou, e nenhum erro daqui repete o que veio. Sem `publicKey`, o vault nao
 * esta pronto e nada e gravado.
 */
export class VaultKeysUseCase {
  constructor(
    private readonly store: VaultKeyStore,
    private readonly publicKey: VaultPublicKey | undefined,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async list(userId: string): Promise<VaultDto> {
    const records = await this.store.list(userId);
    return { ready: this.publicKey !== undefined, keys: VAULT_KEY_NAMES.map((name) => entryOf(name, records)) };
  }

  async save(userId: string, name: string, body: unknown): Promise<VaultEntryDto> {
    const known = knownName(name);
    if (!this.publicKey) {
      throw new HttpError(503, "O vault não está pronto neste ambiente.", { code: VAULT_NOT_READY_CODE });
    }
    const input = saveVaultKeyInputSchema.safeParse(body);
    if (!input.success) {
      // Mensagem fixa: a do validador cita nomes de campo que vieram no corpo.
      throw new BadRequestError(
        `Envie só "value": a chave, de ${VAULT_KEY_MIN_LENGTH} a ${VAULT_KEY_MAX_LENGTH} caracteres, sem espaços nem acentos.`,
      );
    }
    const { value } = input.data;
    const now = this.now();
    const result = await this.store.saveCandidate({
      userId,
      name: known,
      sealed: sealSecret(this.publicKey, { userId, name: known }, value),
      lastFour: value.length >= VAULT_LAST_FOUR_MIN_LENGTH ? value.slice(-4) : null,
      now,
      limit: { max: VAULT_SAVES_PER_HOUR, windowMs: HOUR_MS },
    });
    if (!result.saved) {
      const retryAfterSeconds = Math.max(1, Math.ceil((result.retryAt.getTime() - now.getTime()) / 1000));
      throw new TooManyRequestsError("Muitas chaves salvas na última hora. Tente de novo mais tarde.", { retryAfterSeconds });
    }
    return entryOf(known, result.keys);
  }

  async remove(userId: string, name: string): Promise<void> {
    await this.store.remove(userId, knownName(name));
  }
}

function knownName(name: string): VaultKeyName {
  // Sem repetir o que veio: alguem pode por a chave no lugar do nome.
  if (!isVaultKeyName(name)) throw new NotFoundError("O vault não tem uma chave com este nome.");
  return name;
}

function entryOf(name: VaultKeyName, records: readonly VaultKeyRecord[]): VaultEntryDto {
  const of = (slot: VaultKeyRecord["slot"]): VaultKeyDto | null => {
    const record = records.find((item) => item.name === name && item.slot === slot);
    if (!record) return null;
    return {
      lastFour: record.lastFour,
      status: record.status,
      checkFailed: record.status === "checking" && !record.awaitingCheck,
      savedAt: record.savedAt.toISOString(),
      checkedAt: record.checkedAt?.toISOString() ?? null,
    };
  };
  return { name, current: of("current"), candidate: of("candidate") };
}
