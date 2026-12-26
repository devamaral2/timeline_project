import type { ProviderModelDto, ProvidersDto } from "@repo/contracts/providers";
import type { VaultEntryDto } from "@repo/contracts/vault";
import type { VaultKeysUseCase } from "../vault-keys/vault-keys.usecase";

/** O retrato que o worker publicou no `agents.db` (spec #434): a API nao carrega o pi (ADR 0039). */
export interface ProviderCatalogReader {
  /** `undefined` antes da primeira publicacao. */
  read(): Promise<readonly { id: string; name: string; defaultModel?: string; models: readonly ProviderModelDto[] }[] | undefined>;
}

/** Os provedores que a pessoa pode ligar, com o que ela ja ligou. */
export class ProvidersUseCase {
  constructor(
    private readonly catalog: ProviderCatalogReader,
    private readonly vault: VaultKeysUseCase,
  ) {}

  async list(userId: string): Promise<ProvidersDto> {
    const published = await this.catalog.read();
    const keys = await this.vault.entries(userId, (published ?? []).map((provider) => provider.id));
    return {
      published: published !== undefined,
      ready: this.vault.ready,
      providers: (published ?? []).map((provider, index) => {
        const { current, candidate } = keys[index] as VaultEntryDto<string>;
        return {
          id: provider.id,
          name: provider.name,
          defaultModel: provider.defaultModel ?? provider.models[0]?.id ?? "",
          models: provider.models.map((model) => ({ ...model })),
          connected: current?.status === "valid",
          current,
          candidate,
        };
      }),
    };
  }
}
