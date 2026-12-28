/**
 * Os outros provedores de modelos (ADR 0098): os que a pessoa acrescenta em Conexões com o endereço dela, por fora do catálogo.
 * Só os compatíveis com a API da OpenAI (`/chat/completions`), com a chave em `Authorization: Bearer`. JS de verdade, com o
 * subpath `@repo/contracts/custom-providers`: a tela confere o endereço com a mesma regra da API.
 *
 * A chave é do vault, com o id do provedor como nome (`PUT /api/ai/vault/<id>`), e nenhum formato daqui a traz.
 */
import type { VaultKeyDto } from "./vault";

/** O começo do id de todo provedor da pessoa: nenhum provedor do catálogo nem serviço do vault começa assim. */
export const CUSTOM_PROVIDER_PREFIX = "custom-";
export const isCustomProviderId = (id: string): boolean => id.startsWith(CUSTOM_PROVIDER_PREFIX);

/** Como uma execucao antiga mostra quem respondeu, quando so guardou o id: ele nao diz nada a ninguem. */
export const CUSTOM_PROVIDER_LABEL = "Provedor seu, de Conexões";
/** O texto de um provedor de que so se tem o id: o do catálogo é legível, o da pessoa não. */
export const providerIdLabel = (id: string): string => (isCustomProviderId(id) ? CUSTOM_PROVIDER_LABEL : id);

export const MAX_CUSTOM_PROVIDERS = 10;
export const MAX_CUSTOM_PROVIDER_MODELS = 20;
export const MAX_CUSTOM_PROVIDER_NAME = 60;
export const MAX_CUSTOM_PROVIDER_ADDRESS = 300;
export const MAX_CUSTOM_MODEL_ID = 200;
export const MAX_CUSTOM_MODEL_NAME = 80;
/** O identificador de um modelo vai no corpo do pedido e no log da execução: texto visível, sem espaço. */
export const CUSTOM_MODEL_ID_PATTERN = /^[\x21-\x7e]+$/;

export interface CustomProviderModel {
  /** O identificador que vai no pedido ("meta-muse-glimmer"). */
  id: string;
  name: string;
}

export interface CustomProviderDto {
  /** Também o nome da chave dele no vault. */
  id: string;
  name: string;
  /** Não muda depois de salvo: a chave nunca vai a um endereço diferente do que a pessoa viu ao colá-la. */
  baseUrl: string;
  /** O primeiro é o que confere a chave e o que vira o padrão de quem ainda não tem um. */
  models: CustomProviderModel[];
  /** A pessoa tem uma chave dele aceita e em vigor. */
  connected: boolean;
  current: VaultKeyDto | null;
  candidate: VaultKeyDto | null;
}

/** `GET /api/ai/custom-providers`. */
export interface CustomProvidersDto {
  /** `false`: o par do vault não está configurado neste ambiente e nenhuma chave pode ser salva. */
  ready: boolean;
  /** Em ordem de nome. */
  providers: CustomProviderDto[];
}

/** O corpo de `PUT /api/ai/custom-providers/:id`. O nome de um modelo é opcional: vazio, vale o identificador. */
export interface UpdateCustomProviderInput {
  name: string;
  models: { id: string; name?: string }[];
}

/** O corpo de `POST /api/ai/custom-providers`. */
export interface CreateCustomProviderInput extends UpdateCustomProviderInput {
  baseUrl: string;
}

export const CUSTOM_PROVIDER_ERROR_CODES = ["custom_provider_address_invalid", "custom_provider_name_taken", "custom_provider_limit_reached"] as const;
export type CustomProviderErrorCode = (typeof CUSTOM_PROVIDER_ERROR_CODES)[number];

/** O texto de cada recusa, para a API responder e a tela mostrar o mesmo. */
export const CUSTOM_PROVIDER_ERROR_MESSAGES: Record<CustomProviderErrorCode, string> = {
  custom_provider_address_invalid: "Use um endereço público que comece com https://, sem porta, como https://modelos.exemplo.com/v1.",
  custom_provider_name_taken: "Você já tem um provedor com esse nome. Escolha outro.",
  custom_provider_limit_reached: `Você chegou ao limite de ${MAX_CUSTOM_PROVIDERS} provedores. Remova um para adicionar outro.`,
};

/** Os finais que só existem dentro de uma rede. Quem confere o que o nome resolve é o worker, a cada pedido. */
const INTERNAL_SUFFIXES = [".localhost", ".local", ".internal", ".lan", ".home", ".corp", ".svc"];

/**
 * O endereço como ele é guardado, sem a barra do fim e sem o `/chat/completions` que a documentação de alguns serviços mostra junto;
 * `undefined` quando não serve: só https, na porta 443, com um nome público, sem usuário, busca nem âncora.
 */
export function customProviderAddress(raw: string): string | undefined {
  const text = raw.trim();
  if (text.length > MAX_CUSTOM_PROVIDER_ADDRESS || !URL.canParse(text)) return undefined;
  const url = new URL(text);
  if (url.protocol !== "https:" || url.port || url.username || url.password || url.search || url.hash) return undefined;
  const host = url.hostname.replace(/\.$/, "");
  // Um endereço numérico (IPv4 ou IPv6) nunca acaba num nome de domínio, que começa por letra.
  if (!/\.[a-z][a-z0-9-]*$/.test(host) || INTERNAL_SUFFIXES.some((suffix) => host.endsWith(suffix))) return undefined;
  return `https://${host}${url.pathname.replace(/\/+$/, "").replace(/\/chat\/completions$/, "").replace(/\/+$/, "")}`;
}
