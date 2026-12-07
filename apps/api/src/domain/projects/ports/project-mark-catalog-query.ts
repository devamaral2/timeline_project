import type { ProjectMarkCatalog } from "../types/project-mark-catalog";

/** A leitura do catalogo da marca. Nao ha escrita: o catalogo muda so por migration. */
export interface ProjectMarkCatalogQuery {
  read(): Promise<ProjectMarkCatalog>;
}
