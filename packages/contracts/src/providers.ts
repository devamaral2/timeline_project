/**
 * Os provedores de modelos que a pessoa pode ligar (spec #434): o que `GET /api/ai/providers` devolve. So tipos.
 *
 * Ligar e desligar e pelo vault: `PUT` e `DELETE /api/ai/vault/<id do provedor>`, com o id como nome da chave.
 */
import type { ModelEffort } from "./agent/model.dto";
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
