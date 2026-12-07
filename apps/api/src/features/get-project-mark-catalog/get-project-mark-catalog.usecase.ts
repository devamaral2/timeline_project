import { createHash } from "node:crypto";
import type { ProjectMarkCatalogDto } from "@repo/contracts";
import { PROJECT_MARK_GRID, PROJECT_MARK_STROKE_WIDTH } from "../../domain";
import type { ProjectMarkCatalogQuery } from "../../domain/ports";

export class GetProjectMarkCatalogUseCase {
  constructor(private readonly catalog: ProjectMarkCatalogQuery) {}

  /** O catalogo com a versao, que sai do proprio conteudo: quem muda o catalogo numa migration nao a atualiza a mao. */
  async execute(): Promise<ProjectMarkCatalogDto> {
    const content = { grid: PROJECT_MARK_GRID, strokeWidth: PROJECT_MARK_STROKE_WIDTH, ...(await this.catalog.read()) };
    const version = `sha256-${createHash("sha256").update(JSON.stringify(content)).digest("base64url")}`;
    return { version, ...content };
  }
}
