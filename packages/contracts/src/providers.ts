/**
 * Os provedores de modelos que a pessoa pode ligar (spec #434): o que `GET /api/ai/providers` devolve, os do catalogo e as
 * APIs personalizadas que ela mesma cadastrou (ADR 0098).
 *
 * Ligar e desligar e pelo vault: `PUT` e `DELETE /api/ai/vault/<id do provedor>`, com o id como nome da chave.
 */
import type { ModelEffort, ModelSelection } from "./agent/model.dto";
import type { FreeUsageDto } from "./agent/model.dto";

export type { FreeUsageDto };
import type { VaultKeyDto } from "./vault";

export interface ProviderModelDto {
  id: string;
  name: string;
  /** Os niveis de esforco que o modelo aceita; vazio quando nao ha o que escolher. */
  efforts: ModelEffort[];
}

export interface ProviderDto {
  /** O id do provedor, que e tambem o nome da chave dele no vault. */
  id: string;
  name: string;
  /** O modelo que vira o padrao da pessoa quando a primeira chave deste provedor e ligada. */
  defaultModel: string;
  models: ProviderModelDto[];
  /** A pessoa tem uma chave deste provedor aceita e em vigor. */
  connected: boolean;
  /** As chaves da pessoa para ele, como no vault: a em vigor e a nova que ainda nao a substituiu. */
  current: VaultKeyDto | null;
  candidate: VaultKeyDto | null;
  /** So numa API personalizada (ADR 0098): o que a pessoa cadastrou, para ela editar. */
  custom?: CustomProviderConfig;
}

/** Os formatos de API que uma API personalizada pode falar: os nomes sao os do pi (`api` do `models.json`). */
export const CUSTOM_PROVIDER_APIS = ["openai-completions", "openai-responses", "anthropic-messages"] as const;
export type CustomProviderApi = (typeof CUSTOM_PROVIDER_APIS)[number];

/** O id de uma API personalizada comeca assim: nenhum provedor do pi nem servico do vault usa o prefixo. */
export const CUSTOM_PROVIDER_ID_PREFIX = "custom-";
export const isCustomProviderId = (id: string): boolean => id.startsWith(CUSTOM_PROVIDER_ID_PREFIX);
/** Quem escreveu, quando so se sabe o id de uma API personalizada (a execucao so guarda o id, e a pessoa pode te-la removido). */
export const CUSTOM_PROVIDER_LABEL = "API personalizada";

export const MAX_CUSTOM_PROVIDERS = 20;
export const MAX_CUSTOM_PROVIDER_MODELS = 50;
export const MAX_CUSTOM_PROVIDER_NAME = 60;
export const MAX_CUSTOM_PROVIDER_URL = 500;
export const MAX_CUSTOM_MODEL_TEXT = 200;
/** O que o pi assume num modelo que nao diz (https://pi.dev/schemas/models.schema.json). */
export const CUSTOM_MODEL_CONTEXT_WINDOW = 128_000;
export const CUSTOM_MODEL_MAX_TOKENS = 16_384;
export const CUSTOM_MODEL_CONTEXT_RANGE = { min: 4_000, max: 10_000_000 } as const;
export const CUSTOM_MODEL_MAX_TOKENS_RANGE = { min: 256, max: 1_000_000 } as const;

/** Um modelo de uma API personalizada, com o que o pi precisa saber dele. */
export interface CustomProviderModel {
  /** O id que vai no pedido, como o servico o escreve. */
  id: string;
  name: string;
  /** Aceita niveis de raciocinio. */
  reasoning: boolean;
  /** Le imagens. */
  images: boolean;
  /** Quantos tokens cabem na conversa, e quantos numa resposta. */
  contextWindow: number;
  maxTokens: number;
}

export interface CustomProviderConfig {
  /** O endereco base, com `https`. Nao muda depois de criado: a chave salva e deste endereco. */
  baseUrl: string;
  api: CustomProviderApi;
  /** Mandar a chave tambem como `Authorization: Bearer` (o `authHeader` do pi). */
  authHeader: boolean;
  /** Na ordem em que a pessoa os escreveu; o primeiro confere a chave e e o padrao do provedor. */
  models: CustomProviderModel[];
}

/** O que `POST` e `PUT /api/ai/custom-providers` devolvem. O `id` e o nome da chave no vault e o provedor nas escolhas de modelo. */
export interface CustomProviderDto extends CustomProviderConfig {
  id: string;
  name: string;
}

/** Um modelo como a pessoa o envia: so o `id` e obrigatorio. */
export type CustomProviderModelInput = Pick<CustomProviderModel, "id"> & Partial<Omit<CustomProviderModel, "id">>;

/** `PUT /api/ai/custom-providers/:id`: tudo menos o endereco. */
export interface UpdateCustomProviderInput {
  name: string;
  api: CustomProviderApi;
  authHeader?: boolean;
  models: CustomProviderModelInput[];
}

/** `POST /api/ai/custom-providers`. A chave nao vem aqui: ela se salva no vault, com o id devolvido como nome. */
export interface CreateCustomProviderInput extends UpdateCustomProviderInput {
  baseUrl: string;
}

/** Os `code` das recusas proprias do cadastro. */
export const CUSTOM_PROVIDER_URL_CODE = "custom_provider_url" as const;
export const CUSTOM_PROVIDER_LIMIT_CODE = "custom_provider_limit" as const;

const LOCAL_SUFFIXES = [".localhost", ".local", ".internal", ".lan", ".home", ".corp", ".svc"];

/**
 * O endereco base como ele e guardado, sem a barra do fim; `undefined` quando nao serve. So `https` na porta 443 e um nome de
 * dominio, porque o servidor nao alcanca outra coisa (ADR 0086), e sem usuario, senha, `?` nem `#`, onde uma chave ficaria a
 * vista. Que o nome leva a internet publica quem confere e o worker, a cada conexao (`createPublicFetch`).
 */
export function customProviderBaseUrl(raw: string): string | undefined {
  const text = raw.trim();
  if (text.length > MAX_CUSTOM_PROVIDER_URL || !/^https:\/\/[^\s\\{}?#@]+$/i.test(text) || !URL.canParse(text)) return undefined;
  const url = new URL(text);
  const host = url.hostname.replace(/\.$/, "").toLowerCase();
  // O ultimo pedaco de um nome publico tem letra: um IP, em qualquer escrita, nao passa.
  if (url.port !== "" || !/\.[a-z][a-z0-9-]*$/.test(host) || LOCAL_SUFFIXES.some((suffix) => host.endsWith(suffix))) return undefined;
  return `${url.origin}${url.pathname}`.replace(/\/+$/, "");
}

export interface ProvidersDto {
  /** `false`: o worker ainda nao publicou o catalogo (primeira subida); `providers` vem vazio. */
  published: boolean;
  /** `false`: o par do vault nao esta configurado neste ambiente e nenhuma chave pode ser salva. */
  ready: boolean;
  /** Em ordem de nome, os do catalogo e as APIs personalizadas da pessoa. */
  providers: ProviderDto[];
}

/**
 * O estado do modelo padrao da pessoa (spec #434, #479):
 * - `unset`: ela ainda nao escolheu e nenhum provedor ligado deu um padrao;
 * - `ready`: da para usar agora, com a chave em vigor;
 * - `missing_key`: o padrao escolhido e de um provedor sem chave em vigor (ou cuja chave foi apagada/recusada);
 * - `retired`: o modelo ou o provedor saiu do catalogo.
 */
export type DefaultModelStatus = "unset" | "ready" | "missing_key" | "retired";

/** `GET` e `PUT /api/ai/default-model`: o modelo padrao da pessoa. O corpo do `PUT` e um `ModelSelection`. */
export interface DefaultModelDto {
  /** O que a pessoa escolheu (ou o que a primeira chave ligada definiu); `null` quando ainda nao ha padrao. */
  default: ModelSelection | null;
  status: DefaultModelStatus;
}

/** O modelo que a pessoa escolhe para o roteador (spec #434, #481). O corpo do `PUT`. */
export interface RouterModelSelection {
  provider: string;
  model: string;
}

/**
 * - `app`: sem escolha, vale o modelo do app;
 * - `ready`: a escolha e usada;
 * - `missing_key` e `refused`: a chave foi apagada ou recusada, e os pedidos vao direto ao agente geral;
 * - `retired`: o modelo saiu do catalogo.
 */
export type RouterModelStatus = "app" | "ready" | "missing_key" | "refused" | "retired";

/** `GET`, `PUT` e `DELETE /api/ai/router-model`. */
export interface RouterModelDto {
  model: RouterModelSelection | null;
  status: RouterModelStatus;
  /** Os ids dos provedores que podem atender o roteador (os que garantem a privacidade em cada pedido). */
  providers: string[];
}
