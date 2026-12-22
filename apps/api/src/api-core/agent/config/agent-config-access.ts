import { ForbiddenError, NotFoundError } from "../../../common/http-errors";
import { z } from "zod";
import type { AuthenticatedUser } from "../../../http/request-identity/authenticated-user";
import { InvalidInputError } from "../errors/agent.errors";
import { AgentFileInputError, AgentFileNotFoundError } from "@repo/agent-files";

/**
 * Quem administra (o papel `admin`, que o auth informa em cada sessao) le e altera a configuracao do agente (#461).
 * Quem nao e administrador, e toda chave de acesso, link ou chamador interno, recebe 403.
 */
export function assertConfigAdmin(actor: AuthenticatedUser): void {
  if (actor.admin !== true) throw new ForbiddenError("Só quem administra altera a configuração do agente.");
}

/** Os administradores que ja usaram a configuracao neste processo: os que ganham os artefatos de skills, agentes e roteadoras. */
export class ConfigAdmins {
  private readonly ids = new Set<string>();

  list(): readonly string[] {
    return [...this.ids];
  }

  /** `true` na primeira vez que a pessoa aparece. */
  adopt(userId: string): boolean {
    if (this.ids.has(userId)) return false;
    this.ids.add(userId);
    return true;
  }
}

export function parseConfigInput<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new InvalidInputError(z.prettifyError(parsed.error));
  return parsed.data;
}

/** Arquivo ou backup que nao existe vira 404 e o pedido que o servico recusa (caminho fora da pasta, arquivo grande) vira 400; o resto segue como estava. */
export function configAsNotFound<T>(run: () => Promise<T> | T): Promise<T> {
  return Promise.resolve()
    .then(run)
    .catch((error: unknown) => {
      if (error instanceof AgentFileNotFoundError) throw new NotFoundError(error.message);
      if (error instanceof AgentFileInputError) throw new InvalidInputError(error.message);
      throw error;
    });
}

export const configPath = z.string().min(1).max(300);
