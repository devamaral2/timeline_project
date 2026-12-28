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
} from "@repo/contracts/vault";
import { saveVaultKeyInputSchema } from "@repo/contracts/schemas";
import { CustomProviderNotFoundError, type VaultKeyRecord, type VaultKeyStore } from "@repo/domain";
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
    /** Os ids dos provedores que a pessoa pode ligar, os do catalogo publicado (spec #434) e os que ela acrescentou (ADR 0098): nomes aceitos, alem dos servicos. */
    private readonly providerIds: (userId: string) => Promise<readonly string[]> = async () => [],
    private readonly now: () => Date = () => new Date(),
  ) {}

  get ready(): boolean {
    return this.publicKey !== undefined;
  }

  /** So os nomes dos servicos: as chaves dos provedores saem em `GET /api/ai/providers`. */
  async list(userId: string): Promise<VaultDto> {
    const records = await this.store.list(userId);
    return { ready: this.ready, keys: VAULT_KEY_NAMES.map((name) => entryOf(name, records)) };
  }

  /** As chaves da pessoa para estes nomes, na ordem pedida. */
  async entries(userId: string, names: readonly string[]): Promise<VaultEntryDto<string>[]> {
    const records = await this.store.list(userId);
    return names.map((name) => entryOf(name, records));
  }

  async save(userId: string, name: string, body: unknown): Promise<VaultEntryDto<string>> {
    if (!(await this.accepts(userId, name))) throw unknownName();
    if (!this.publicKey) {
      throw new HttpError(503, "Não dá para salvar chaves agora. Avise quem administra o app.", { code: VAULT_NOT_READY_CODE });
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
      name,
      sealed: sealSecret(this.publicKey, { userId, name }, value),
      lastFour: value.length >= VAULT_LAST_FOUR_MIN_LENGTH ? value.slice(-4) : null,
      now,
      limit: { max: VAULT_SAVES_PER_HOUR, windowMs: HOUR_MS },
    }).catch((error: unknown) => {
      // O provedor da pessoa foi removido entre a conferencia do nome e a gravacao.
      throw error instanceof CustomProviderNotFoundError ? unknownName() : error;
    });
    if (!result.saved) {
      const retryAfterSeconds = Math.max(1, Math.ceil((result.retryAt.getTime() - now.getTime()) / 1000));
      throw new TooManyRequestsError("Muitas chaves salvas na última hora. Tente de novo mais tarde.", { retryAfterSeconds });
    }
    return entryOf(name, result.keys);
  }

  async remove(userId: string, name: string): Promise<void> {
    // Um provedor que saiu do catalogo continua apagavel por quem tem a chave dele.
    const known = (await this.accepts(userId, name)) || (await this.store.list(userId)).some((record) => record.name === name);
    if (!known) throw unknownName();
    await this.store.remove(userId, name);
  }

  private async accepts(userId: string, name: string): Promise<boolean> {
    return isVaultKeyName(name) || (await this.providerIds(userId)).includes(name);
  }
}

/** Sem repetir o que veio: alguem pode por a chave no lugar do nome. */
function unknownName(): NotFoundError {
  return new NotFoundError("O vault não tem uma chave com este nome.");
}

function entryOf<Name extends string>(name: Name, records: readonly VaultKeyRecord[]): VaultEntryDto<Name> {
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
