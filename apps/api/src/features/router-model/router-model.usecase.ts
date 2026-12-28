import {
  type ModelStateSources,
  providerKeyStates,
  ROUTER_MODEL_PROVIDER,
  type RouterModelChoice,
  routerModelProblem,
  routerModelStatus,
} from "@repo/agents/catalog";
import type { RouterModelDto } from "@repo/contracts/providers";
import { routerModelSelectionSchema } from "@repo/contracts/schemas";
import type { RouterModelPreferenceStore } from "@repo/domain";
import { BadRequestError, HttpError } from "../../common/http-errors";

/**
 * O modelo do roteador da pessoa (spec #434, ticket #481). A regra do que entra (so o OpenRouter, pela privacidade) e de
 * `@repo/agents/catalog`; aqui so se le o estado e se grava ou limpa a escolha.
 */
export class RouterModelUseCase {
  constructor(
    private readonly sources: Pick<ModelStateSources, "catalog" | "keys">,
    private readonly preferences: RouterModelPreferenceStore,
  ) {}

  async get(userId: string): Promise<RouterModelDto> {
    const [choice, catalog = [], keys] = await Promise.all([this.preferences.getRouter(userId), this.sources.catalog(userId), this.sources.keys(userId)]);
    const status = routerModelStatus({ choice, catalog, ...providerKeyStates(catalog, keys) });
    return { model: choice ? { provider: choice.provider, model: choice.model } : null, status, providers: [ROUTER_MODEL_PROVIDER] };
  }

  async set(userId: string, body: unknown): Promise<RouterModelDto> {
    const input = routerModelSelectionSchema.safeParse(body);
    // Mensagem fixa: a do validador cita nomes de campo que vieram no corpo.
    if (!input.success) throw new BadRequestError('Envie "provider" e "model".');
    await this.save(userId, input.data);
    return this.get(userId);
  }

  async clear(userId: string): Promise<RouterModelDto> {
    await this.preferences.clearRouter(userId);
    return this.get(userId);
  }

  private async save(userId: string, choice: RouterModelChoice): Promise<void> {
    const catalog = await this.sources.catalog(userId);
    if (!catalog) throw new HttpError(503, "A lista de provedores ainda não foi publicada. Tente de novo em instantes.");
    const states = providerKeyStates(catalog, await this.sources.keys(userId));
    const problem = routerModelProblem(choice, { ...states, catalog });
    if (problem) throw new HttpError(400, problem.message, { code: problem.code });
    await this.preferences.setRouter(userId, choice);
  }
}
