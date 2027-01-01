import { c, rowDecoder, type SqliteDatabase, sql } from "@repo/sqlite";
import type { ModelEffort } from "./model-catalog";

export interface ProviderModelSnapshot {
  id: string;
  name: string;
  /** Os esforcos que o modelo aceita, na escala do seletor; vazio quando ele nao raciocina. */
  efforts: ModelEffort[];
  /** Quem fez o modelo; so nos do computador da pessoa, cujo relato ja o diz. */
  company?: { id: string; name: string };
}

export interface ProviderSnapshot {
  /** O id do provedor no pi; e tambem o nome da chave dele no vault. */
  id: string;
  name: string;
  /** O modelo que vira o padrao da pessoa quando a primeira chave deste provedor e ligada. */
  defaultModel: string;
  models: ProviderModelSnapshot[];
  /** So no catalogo de uma pessoa: o provedor e um computador dela (ADR 0107), que nao tem chave; vale enquanto esta ligado. */
  machine?: { online: boolean };
}

const catalogRow = rowDecoder({ providers: c.json<ProviderSnapshot[]>() });

/**
 * O retrato do catalogo de provedores (spec #434): o worker, que carrega o pi, publica ao subir; a API so le. Uma linha so,
 * trocada inteira: quem le ve o retrato de uma publicacao, nunca meio de duas.
 */
export class SqliteProviderCatalogRepository {
  constructor(private readonly database: SqliteDatabase) {}

  async publish(providers: readonly ProviderSnapshot[], at: Date = new Date()): Promise<void> {
    await this.database.execute(sql`
      INSERT INTO provider_catalog (id, providers, published_at) VALUES (1, ${JSON.stringify(providers)}, ${at})
      ON CONFLICT (id) DO UPDATE SET providers = excluded.providers, published_at = excluded.published_at`);
  }

  /** `undefined` antes da primeira publicacao. */
  async read(): Promise<ProviderSnapshot[] | undefined> {
    const row = await this.database.get(sql`SELECT providers FROM provider_catalog WHERE id = 1`, catalogRow);
    return row?.providers;
  }
}
