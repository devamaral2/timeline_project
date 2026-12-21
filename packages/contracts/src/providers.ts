/**
 * Os provedores de modelos que a pessoa pode ligar (spec #434): o que `GET /api/ai/providers` devolve. So tipos.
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
}

export interface ProvidersDto {
  /** `false`: o worker ainda nao publicou o catalogo (primeira subida); `providers` vem vazio. */
  published: boolean;
  /** `false`: o par do vault nao esta configurado neste ambiente e nenhuma chave pode ser salva. */
  ready: boolean;
  /** Em ordem de nome. */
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
