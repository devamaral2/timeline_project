import type { AgentRunUpdateData } from "@repo/contracts/agent-runs";
import type { ClassifiedCall, ServiceCatalog } from "./catalog";
import { decideWrite, type WritePermissions } from "./rule";

/**
 * A trava de uma escrita (ADR 0095): em volta da execucao da ferramenta, e nao em `beforeToolCall`, para valer na chamada
 * direta, no sub-agente e na retomada. O que nao esta liberado nao sai do worker.
 */

/** O que o log da execucao guarda de cada escrita: nunca os parametros, o conteudo ou a chave. */
export type ExternalWriteEntry = AgentRunUpdateData<"external.write">;

/**
 * A acao ficou retida. A mensagem e um texto do produto, sem nada que veio de fora: a conferencia de conteudo a deixa passar,
 * como o recado do box.
 */
export class ExternalWriteHeldError extends Error {
  constructor(action: string) {
    super(
      `Não executei. ${action}: precisa do sim da pessoa, e por enquanto não há como aprovar; em Configurações ela só libera o trabalho comum (branch do agente, commit, PR e issue) nos repositórios que escolher. Nada foi enviado ao serviço. Não tente o mesmo por outra ferramenta ou caminho: siga com o que não depende disso e diga à pessoa o que ficou por fazer.`,
    );
    this.name = "ExternalWriteHeldError";
  }
}

export interface WriteGateOptions {
  /** O nome da chave no vault, que e o do servico. */
  service: string;
  catalog: ServiceCatalog | undefined;
  permissions: WritePermissions;
  /** Grava no log da execucao. Lancar antes da chamada a impede: nada sai sem registro. */
  record(entry: ExternalWriteEntry): Promise<void>;
}

export interface GatedCall {
  toolCallId: string;
  tool: string;
  /** Os parametros que vao na chamada. */
  args: Readonly<Record<string, unknown>>;
  /** O sinal da chamada: interrompida no meio, o desfecho dela nao se sabe. */
  signal?: AbortSignal;
}

export type WriteGate = <T>(call: GatedCall, send: () => Promise<T>) => Promise<T>;

/** A escrita que o catalogo nao conhece: pergunta, e permissao nenhuma a libera. */
const outsideCatalog = (service: string, tool: string): ClassifiedCall => ({
  operation: "unknown",
  level: "ask",
  destination: undefined,
  allowable: false,
  summary: `Usar ${tool} (${service}), uma ferramenta de escrita fora do catálogo`,
});

export function createWriteGate({ service, catalog, permissions, record }: WriteGateOptions): WriteGate {
  return async ({ toolCallId, tool, args, signal }, send) => {
    const call = catalog?.kindOf(tool) === "write" ? await catalog.classify(tool, args) : outsideCatalog(service, tool);
    const entry = { toolCallId, service, tool, operation: call.operation, ...(call.destination ? { destination: call.destination } : {}) };
    if ((await decideWrite({ service, ...call }, permissions)) !== "free") {
      await record({ ...entry, outcome: "held" });
      throw new ExternalWriteHeldError(call.summary);
    }
    const authorized = { ...entry, authorizedBy: "rule" as const };
    // Antes de sair: se o worker cair no meio, o log ja diz o que pode ter acontecido.
    await record({ ...authorized, outcome: "sent" });
    // O desfecho que nao grava (o lease perdido) nao troca o resultado da chamada: o `sent` fica.
    const finish = (outcome: "done" | "failed") => record({ ...authorized, outcome }).catch(() => undefined);
    try {
      const result = await send();
      await finish("done");
      return result;
    } catch (error) {
      // Cancelada ou com o worker caindo, a chamada pode ter valido do lado de la: o registro fica no `sent`.
      if (!signal?.aborted) await finish("failed");
      throw error;
    }
  };
}
