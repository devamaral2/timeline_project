import type { ProviderModelDto, ProvidersDto } from "@repo/contracts/providers";
import type { VaultEntryDto } from "@repo/contracts/vault";
import type { CustomProviderStore } from "@repo/domain";
import type { VaultKeysUseCase } from "../vault-keys/vault-keys.usecase";

/** O catalogo da pessoa: o retrato que o worker publicou no `agents.db` (a API nao carrega o pi, ADR 0039) e as APIs dela (ADR 0098). */
export interface PersonCatalogReader {
  /** `undefined` antes da primeira publicacao. */
  catalog(userId: string): Promise<readonly { id: string; name: string; defaultModel?: string; models: readonly ProviderModelDto[] }[] | undefined>;
}

/** Os provedores que a pessoa pode ligar, com o que ela ja ligou. */
export class ProvidersUseCase {
  constructor(
    private readonly sources: PersonCatalogReader,
    private readonly customProviders: Pick<CustomProviderStore, "list">,
    private readonly vault: VaultKeysUseCase,
  ) {}

  async list(userId: string): Promise<ProvidersDto> {
    const [catalog, custom] = await Promise.all([this.sources.catalog(userId), this.customProviders.list(userId)]);
    const keys = await this.vault.entries(userId, (catalog ?? []).map((provider) => provider.id));
    return {
      published: catalog !== undefined,
      ready: this.vault.ready,
      providers: (catalog ?? []).map((provider, index) => {
        const { current, candidate } = keys[index] as VaultEntryDto<string>;
        const own = custom.find((item) => item.id === provider.id);
        return {
          id: provider.id,
          name: provider.name,
          defaultModel: provider.defaultModel ?? provider.models[0]?.id ?? "",
          models: provider.models.map((model) => ({ ...model })),
          connected: current?.status === "valid",
          current,
          candidate,
          ...(own ? { custom: { baseUrl: own.baseUrl, api: own.api, authHeader: own.authHeader, models: own.models } } : {}),
        };
      }),
    };
  }
}
