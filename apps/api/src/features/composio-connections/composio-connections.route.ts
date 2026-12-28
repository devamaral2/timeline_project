import type {
  ComposioConnectionsDto,
  ComposioToolkitDetailDto,
  ComposioToolkitDto,
  ComposioToolkitGuideStateDto,
  StartComposioConnectionResult,
} from "@repo/contracts";
import { startComposioConnectionInputSchema } from "@repo/contracts/schemas";
import { BadRequestError } from "../../common/http-errors";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type {
  DeleteComposioConnectionUseCase,
  GetComposioToolkitDetailUseCase,
  ListComposioConnectionsUseCase,
  RefreshComposioToolkitGuideUseCase,
  SearchComposioToolkitsUseCase,
  StartComposioConnectionUseCase,
} from "./composio-connections.usecase";

export const listComposioConnectionsOperation = {
  method: "GET",
  path: "/api/ai/connections",
  status: 200,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

export const searchComposioToolkitsOperation = {
  method: "GET",
  path: "/api/ai/connections/toolkits",
  status: 200,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

export const getComposioToolkitDetailOperation = {
  method: "GET",
  path: "/api/ai/connections/toolkits/:slug",
  status: 200,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

export const refreshComposioToolkitGuideOperation = {
  method: "POST",
  path: "/api/ai/connections/toolkits/:slug/guide/refresh",
  status: 200,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

export const startComposioConnectionOperation = {
  method: "POST",
  path: "/api/ai/connections",
  status: 200,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

export const deleteComposioConnectionOperation = {
  method: "DELETE",
  path: "/api/ai/connections/:connectionId",
  status: 204,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value.join(",") : value;
}

function positiveInteger(value: string | string[] | undefined): number | undefined {
  const requested = Number(single(value));
  return Number.isInteger(requested) && requested > 0 ? requested : undefined;
}

/** `GET /api/ai/connections`: as contas do usuario no Composio; sem a chave dele, `configured: false`. */
export function listComposioConnectionsRoute(useCase: ListComposioConnectionsUseCase): ApiRoute {
  return {
    ...listComposioConnectionsOperation,
    handler: ({ actor }): Promise<ComposioConnectionsDto> => useCase.execute(actor.userId),
  };
}

/** `GET /api/ai/connections/toolkits`: o catalogo do Composio, filtrado pelo texto. */
export function searchComposioToolkitsRoute(useCase: SearchComposioToolkitsUseCase): ApiRoute {
  return {
    ...searchComposioToolkitsOperation,
    handler: ({ query, actor }): Promise<ComposioToolkitDto[]> =>
      useCase.execute(actor.userId, { query: single(query.query) ?? "", limit: positiveInteger(query.limit) }),
  };
}

/** `GET /api/ai/connections/toolkits/:slug`: detalhes do servico, contas do usuario e links oficiais. */
export function getComposioToolkitDetailRoute(useCase: GetComposioToolkitDetailUseCase): ApiRoute {
  return {
    ...getComposioToolkitDetailOperation,
    handler: ({ params, actor }): Promise<ComposioToolkitDetailDto> =>
      useCase.execute(actor.userId, params.slug ?? ""),
  };
}

/** `POST /api/ai/connections/toolkits/:slug/guide/refresh`: solicita regeneracao do guia inicial em portugues. */
export function refreshComposioToolkitGuideRoute(useCase: RefreshComposioToolkitGuideUseCase): ApiRoute {
  return {
    ...refreshComposioToolkitGuideOperation,
    handler: ({ params, actor }): Promise<ComposioToolkitGuideStateDto> =>
      useCase.execute(actor.userId, params.slug ?? ""),
  };
}

/** `POST /api/ai/connections`: o Connect Link do servico, os dados que ele pede ou, com `credentials`, a conta ligada. */
export function startComposioConnectionRoute(useCase: StartComposioConnectionUseCase): ApiRoute {
  return {
    ...startComposioConnectionOperation,
    handler: ({ body, actor }): Promise<StartComposioConnectionResult> => {
      const parsed = startComposioConnectionInputSchema.safeParse(body);
      // Mensagem fixa: a do validador cita nomes de campo que vieram no corpo.
      if (!parsed.success) throw new BadRequestError("Informe o serviço, um callbackUrl http(s) e os campos que ele pede");
      return useCase.execute(actor.userId, parsed.data);
    },
  };
}

/** `DELETE /api/ai/connections/:connectionId`: desconecta uma conta do usuario. */
export function deleteComposioConnectionRoute(useCase: DeleteComposioConnectionUseCase): ApiRoute {
  return {
    ...deleteComposioConnectionOperation,
    handler: async ({ params, actor }): Promise<void> => {
      await useCase.execute(actor.userId, params.connectionId ?? "");
    },
  };
}
