import type { AgentRunUpdateData } from "@repo/contracts/agent-runs";
import { uncataloguedWriteLabel } from "@repo/contracts/external-writes";
import type { AskForApproval } from "./approval";
import type { ClassifiedCall, ServiceCatalog } from "./catalog";
import { decideWrite, type WritePermissions } from "./rule";

/**
 * A trava de uma escrita (ADR 0095): em volta da execucao da ferramenta, e nao em `beforeToolCall`, para valer na chamada
 * direta, no sub-agente e na retomada. O que nao esta liberado nao sai do worker.
 */

/** O que o log da execucao guarda de cada escrita: nunca os parametros, o conteudo ou a chave. */
export type ExternalWriteEntry = AgentRunUpdateData<"external.write">;

const NO_ONE_TO_ASK =
  "precisa do sim da pessoa, e esta execução não tem como pedi-lo; em Configurações ela pode escolher os repositórios em que o trabalho comum (branch do agente, commit, PR e issue) sai sem perguntar";

/**
 * A acao ficou retida. A mensagem e um texto do produto, sem nada que veio de fora: a conferencia de conteudo a deixa passar,
 * como o recado do box.
 */
export class ExternalWriteHeldError extends Error {
  constructor(action: string, reason = NO_ONE_TO_ASK) {
    super(
      `Não executei. ${action}: ${reason}. Nada foi enviado ao serviço. Não tente o mesmo por outra ferramenta ou caminho: siga com o que não depende disso e diga à pessoa o que ficou por fazer.`,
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
  /** Com ele a escrita que pergunta vira pedido (`approval.ts`); sem ele, fica retida. */
  ask?: AskForApproval;
  /** Se o erro de `send` prova que o servico nao fez (`outcome.ts`). */
  clearRefusal(error: unknown): boolean;
}

export interface GatedCall {
  toolCallId: string;
  tool: string;
  /** Os parametros que vao na chamada. */
  args: Readonly<Record<string, unknown>>;
}

export type WriteGate = <T>(call: GatedCall, send: () => Promise<T>) => Promise<T>;

/** A escrita que o catalogo nao conhece: pergunta, e permissao nenhuma a libera. */
const outsideCatalog = (service: string, tool: string): ClassifiedCall => ({
  operation: "unknown",
  level: "ask",
  destination: undefined,
  allowable: false,
  summary: uncataloguedWriteLabel(service, tool),
});

export function createWriteGate({ service, catalog, permissions, record, ask, clearRefusal }: WriteGateOptions): WriteGate {
  return async <T>({ toolCallId, tool, args }: GatedCall, send: () => Promise<T>): Promise<T> => {
    const call = catalog?.kindOf(tool) === "write" ? await catalog.classify(tool, args) : outsideCatalog(service, tool);
    const entry = { toolCallId, service, tool, operation: call.operation, ...(call.destination ? { destination: call.destination } : {}) };
    const decision = await decideWrite({ service, ...call }, permissions);
    if (decision.verdict !== "free") {
      await record({ ...entry, outcome: "held" });
      // O `never` nunca vira algo aprovavel. O resultado do pedido e do mesmo tipo do da ferramenta.
      if (decision.verdict === "ask" && ask) return (await ask({ toolCallId, service, tool, args, call, catalog })) as T;
      throw new ExternalWriteHeldError(call.summary);
    }
    const authorized = { ...entry, authorizedBy: decision.authorizedBy };
    // Antes de sair: se o worker cair no meio, o log ja diz o que pode ter acontecido.
    await record({ ...authorized, outcome: "sent" });
    // O desfecho que nao grava (o lease perdido) nao troca o resultado da chamada: o `sent` fica.
    const finish = (outcome: "done" | "failed") => record({ ...authorized, outcome }).catch(() => undefined);
    try {
      const result = await send();
      await finish("done");
      return result;
    } catch (error) {
      // Cancelada, fora do prazo ou sem resposta que se entenda, a chamada pode ter valido do lado de la: fica o `sent`.
      if (clearRefusal(error)) await finish("failed");
      throw error;
    }
  };
}
