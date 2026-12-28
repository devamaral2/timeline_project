import type { InputLimits } from "./input-limits";
import type { AuthenticatedUser } from "./request-identity/authenticated-user";

/** O metodo HTTP de uma rota declarada. */
export type ApiHttpMethod = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

/**
 * Quem a rota aceita: a sessao encaminhada pelo gateway ou a chave de dispositivo de um servico local: o de transcricao, o pipeline
 * de deploy ou o programa dos modelos (cada um com a sua permissao).
 */
export type ApiAuthentication = "gateway-session" | "transcription-device-key" | "deploy-device-key" | "local-models-device-key";

/** Os status de sucesso que uma rota declarada pode devolver. */
export type ApiSuccessStatus = 200 | 201 | 202 | 204;

/**
 * O que uma requisicao entrega ao handler declarado, ja validado pelo
 * registrador: parametros do caminho, query, corpo, headers e a identidade.
 */
export interface ApiRequest {
  params: Readonly<Record<string, string | undefined>>;
  query: Readonly<Record<string, string | string[] | undefined>>;
  body: unknown;
  headers: Readonly<Record<string, string | string[] | undefined>>;
  actor: AuthenticatedUser;
  /**
   * O pedido cancelou esta execucao: a resposta o diz ao auth, que deixa de aceitar o token dela na hora (ADR 0087).
   */
  runCancelled(runId: string): void;
}

/**
 * O contrato HTTP de uma operacao: metodo, caminho, status de sucesso, quem
 * pode chamar e, quando aplicavel, idempotencia. Nao conhece Fastify: qualquer
 * registrador pequeno converte isto para o servidor.
 */
export interface ApiRouteOperation {
  method: ApiHttpMethod;
  /** O caminho no formato do registrador (`/api/tasks/:taskId`). */
  path: string;
  status: ApiSuccessStatus;
  /**
   * O status quando o handler nao tem nada a devolver (a reserva do servico
   * local: 200 com o pedido, 204 sem corpo quando a fila esta vazia).
   */
  statusWhenEmpty?: ApiSuccessStatus;
  authentication: ApiAuthentication;
  /** A criacao aceita `Idempotency-Key`; nas demais o header e ignorado. */
  idempotent?: boolean;
  /** A leitura tambem atende o visitante com o link da agenda (ADR 0027). Sem isto, ele recebe 403. */
  sharedRead?: boolean;
  /**
   * So a sessao de uma pessoa, como o cracha do auth a diz (`crd: session`): a chave de acesso e uma chamada interna sem
   * credencial (o MCP, o worker) recebem 403 (ADR 0066).
   */
  sessionOnly?: boolean;
  /**
   * Um stream (SSE) curto e delimitado que o app do computador mantem aberto como long poll (ADR 0093): fora do teto de streams
   * por pessoa, porque a rota ja limita um poll por computador e cada um acaba sozinho. So vale em rota de stream.
   */
  longPoll?: boolean;
  /** O corpo traz um segredo: um JSON invalido responde sem repetir nada do que veio. */
  secretBody?: boolean;
  /** Os campos do corpo que aceitam mais (ou menos) que o teto geral de texto e de lista. */
  inputLimits?: InputLimits;
  /** O teto do corpo desta rota, em bytes; sem ele, o padrao da API. So quem precisa de mais declara. */
  bodyLimit?: number;
}

/** Uma operacao declarada mais o handler que a executa. `Result` e o que o handler devolve. */
export interface ApiRoute<Result = unknown> extends ApiRouteOperation {
  handler(request: ApiRequest): Promise<Result> | Result;
  /**
   * Leitura condicional: a versao do que o handler devolveu. Ela sai no `ETag`, e o pedido que a traz em
   * `If-None-Match` recebe 304 sem corpo.
   */
  entityTag?(result: Result): string;
  /** O corpo nao pode ficar no cache em disco do navegador (ADR 0074): a resposta sai `no-store`, e o `ETag` continua valendo. */
  noStore?: boolean;
}

/**
 * Um frame de um stream SSE, sem o formato do fio: o registrador o escreve. `id` e o cursor que o cliente devolve ao
 * reconectar (`Last-Event-ID`); `data` vira JSON; `comment` e so um sinal de vida, sem efeito no cliente.
 */
export type ApiStreamFrame = { id?: string; data: unknown } | { comment: string };

/**
 * Uma rota que responde com um stream (SSE) em vez de um corpo so. Nao conhece Fastify: `stream` valida e abre antes de o
 * registrador mandar o primeiro byte (um erro ainda vira a resposta de erro comum), e devolve os frames como um iteravel
 * assincrono que termina com o stream. O `signal` aborta quando o cliente desconecta ou o servidor fecha: o iteravel
 * precisa parar de esperar e liberar o que abriu. `undefined` e a resposta vazia (`statusWhenEmpty`).
 */
export interface ApiStreamRoute extends ApiRouteOperation {
  stream(request: ApiRequest, signal: AbortSignal): Promise<AsyncIterable<ApiStreamFrame> | undefined>;
}

/** Tudo o que o composition root registra: rotas de resposta unica e rotas de stream. */
export type ApiDeclaredRoute = ApiRoute | ApiStreamRoute;

export function isStreamRoute(route: ApiDeclaredRoute): route is ApiStreamRoute {
  return "stream" in route;
}
