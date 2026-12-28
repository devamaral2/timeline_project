import { type CustomProviderDto, type CustomProvidersDto, MAX_CUSTOM_PROVIDER_MODELS } from "@repo/contracts";
import { createCustomProviderInputSchema, updateCustomProviderInputSchema } from "@repo/contracts/schemas";
import type { VaultEntryDto } from "@repo/contracts/vault";
import {
  addCustomProvider, type CustomProvider, CustomProviderError, CustomProviderNotFoundError, type CustomProviderStore, removeCustomProvider, updateCustomProvider,
} from "@repo/domain";
import { BadRequestError, HttpError, NotFoundError } from "../../common/http-errors";
import type { VaultKeysUseCase } from "../vault-keys/vault-keys.usecase";

const MODELS = `"models" (de 1 a ${MAX_CUSTOM_PROVIDER_MODELS}, cada um com um "id" sem espaços)`;

/**
 * Os outros provedores da pessoa (ADR 0098): a API guarda o nome, o endereco e os modelos, e nunca chama o endereco. A chave entra
 * pelo vault (`PUT /api/ai/vault/<id>`), e so o worker a abre e fala com o provedor.
 */
export class CustomProvidersUseCase {
  constructor(
    private readonly store: CustomProviderStore,
    private readonly vault: VaultKeysUseCase,
  ) {}

  async list(userId: string): Promise<CustomProvidersDto> {
    return { ready: this.vault.ready, providers: await this.withKeys(userId, await this.store.list(userId)) };
  }

  create(userId: string, body: unknown): Promise<CustomProviderDto> {
    const input = createCustomProviderInputSchema.safeParse(body);
    // Mensagem fixa: a do validador cita o que veio no corpo, e alguem pode colar a chave no campo errado.
    if (!input.success) throw new BadRequestError(`Envie "name", "baseUrl" e ${MODELS}.`);
    return this.answer(userId, () => addCustomProvider(this.store, userId, input.data));
  }

  update(userId: string, id: string, body: unknown): Promise<CustomProviderDto> {
    const input = updateCustomProviderInputSchema.safeParse(body);
    if (!input.success) throw new BadRequestError(`Envie só "name" e ${MODELS}. O endereço não muda: remova o provedor e adicione outro.`);
    return this.answer(userId, () => updateCustomProvider(this.store, userId, id, input.data));
  }

  async remove(userId: string, id: string): Promise<void> {
    await domainAnswer(() => removeCustomProvider(this.store, userId, id));
  }

  private async answer(userId: string, save: () => Promise<CustomProvider>): Promise<CustomProviderDto> {
    const [saved] = await this.withKeys(userId, [await domainAnswer(save)]);
    return saved as CustomProviderDto;
  }

  private async withKeys(userId: string, providers: readonly CustomProvider[]): Promise<CustomProviderDto[]> {
    const keys = await this.vault.entries(userId, providers.map(({ id }) => id));
    return providers.map(({ id, name, baseUrl, models }, index) => {
      const { current, candidate } = keys[index] as VaultEntryDto<string>;
      return { id, name, baseUrl, models, connected: current?.status === "valid", current, candidate };
    });
  }
}

/** Os erros do dominio como a resposta os diz: o `code` e o que a tela traduz. */
async function domainAnswer<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof CustomProviderNotFoundError) throw new NotFoundError(error.message);
    if (error instanceof CustomProviderError) throw new HttpError(error.code === "custom_provider_address_invalid" ? 400 : 409, error.message, { code: error.code });
    throw error;
  }
}
