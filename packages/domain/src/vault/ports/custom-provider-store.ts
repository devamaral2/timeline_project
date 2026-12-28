import type { CustomProviderConfig } from "@repo/contracts/providers";

/** Uma API personalizada da pessoa (ADR 0098). O `id` e o provedor nas escolhas de modelo e o nome da chave no vault. */
export interface CustomProviderRecord extends CustomProviderConfig {
  id: string;
  name: string;
}

export type CustomProviderChange = Omit<CustomProviderRecord, "id" | "baseUrl">;

/** As APIs personalizadas de cada pessoa no `app.db`: a API as grava, o worker as le para chamar o modelo. */
export interface CustomProviderStore {
  /** As da pessoa, e so dela, na ordem em que foram criadas. */
  list(userId: string): Promise<CustomProviderRecord[]>;
  get(userId: string, id: string): Promise<CustomProviderRecord | undefined>;
  /** `false`: a pessoa ja tem `max`, e nada foi gravado. */
  create(userId: string, provider: CustomProviderRecord, max: number): Promise<boolean>;
  /** Troca tudo menos o endereco, e a chave ainda nao aceita volta a ser conferida; `false` quando a pessoa nao tem esta. */
  update(userId: string, id: string, change: CustomProviderChange): Promise<boolean>;
  /** Apaga o cadastro e as chaves dele no vault, juntos; `false` quando a pessoa nao tem esta. */
  remove(userId: string, id: string): Promise<boolean>;
}
