import type { CustomProviderModel } from "@repo/contracts";

/** Um provedor de modelos que a pessoa acrescentou com o endereco dela (ADR 0098). A chave e do vault, com o `id` como nome. */
export interface CustomProvider {
  id: string;
  name: string;
  /** Ja conferido e normalizado (`customProviderAddress`); nao muda depois de gravado. */
  baseUrl: string;
  /** Pelo menos um. */
  models: CustomProviderModel[];
}

export interface CustomProviderStore {
  /** Na ordem do nome. */
  list(userId: string): Promise<CustomProvider[]>;
  /** `undefined` quando nao existe para esta pessoa. */
  find(userId: string, id: string): Promise<CustomProvider | undefined>;
  /** `decide` ve os da pessoa e diz o que gravar, numa transacao so: se ele lanca, nada muda. O endereco do que ja existe fica. */
  save(userId: string, decide: (current: readonly CustomProvider[]) => CustomProvider): Promise<CustomProvider>;
  /** Apaga o provedor e as chaves dele no vault, juntos. `false` quando nao existe para esta pessoa. */
  remove(userId: string, id: string): Promise<boolean>;
}
