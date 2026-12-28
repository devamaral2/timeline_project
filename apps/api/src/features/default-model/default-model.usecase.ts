import { defaultModelProblem, defaultModelStatus, type ModelStateSources, providerKeyStates, readModelState } from "@repo/agents/catalog";
import type { ModelSelection } from "@repo/contracts";
import type { DefaultModelDto } from "@repo/contracts/providers";
import { modelSelectionSchema } from "@repo/contracts/schemas";
import { BadRequestError, HttpError } from "../../common/http-errors";

/**
 * O modelo padrao da pessoa (spec #434, ticket #479). A decisao e a mesma do worker (`@repo/agents/catalog`): aqui so se
 * le o estado e se grava uma escolha que da para usar agora.
 */
export class DefaultModelUseCase {
  constructor(
    private readonly sources: ModelStateSources,
    private readonly preferences: { set(userId: string, choice: ModelSelection): Promise<unknown> },
  ) {}

  async get(userId: string): Promise<DefaultModelDto> {
    const state = await readModelState(this.sources, userId);
    return { default: state.default ?? null, status: defaultModelStatus(state) };
  }

  async set(userId: string, body: unknown): Promise<DefaultModelDto> {
    const input = modelSelectionSchema.safeParse(body);
    // Mensagem fixa: a do validador cita nomes de campo que vieram no corpo.
    if (!input.success) throw new BadRequestError('Envie "provider", "model" e "effort".');
    const catalog = await this.sources.catalog(userId);
    if (!catalog) throw new HttpError(503, "A lista de provedores ainda não foi publicada. Tente de novo em instantes.");
    const states = providerKeyStates(catalog, await this.sources.keys(userId));
    const problem = defaultModelProblem(input.data, { ...states, catalog });
    if (problem) throw new HttpError(400, problem.message, { code: problem.code });
    await this.preferences.set(userId, input.data);
    return this.get(userId);
  }
}
