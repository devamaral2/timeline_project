import type { z } from "zod";
import { artifactModelOf } from "../../../domain";
import { allowedOf, allowEverywhere, type EntityChangeApplier, type PreparedChanges } from "../../requests/entity-change-applier";
import { entityOutput } from "../../requests/request-agent-schemas";
import type { RequestStore } from "../../requests/request-store";
import type { AgentTool } from "../agent-tool";

/** Os argumentos de `apply_changes`: o que o agente de escrita devolvia, sem o pedido de consulta (esse e a outra ferramenta). */
export const applyChangesInput = entityOutput.omit({ query: true });
export type ApplyChangesInput = z.infer<typeof applyChangesInput>;

/** O que uma tarefa de nada a gravar diz ao agente: ele ve o motivo e decide o que fazer. */
const NOTHING_TO_WRITE = "Nada foi gravado: o lote não cria nem altera nada. Se o pedido não pede registro, responda sem chamar a ferramenta.";

/**
 * `apply_changes`: grava, de uma vez so, tudo o que o pedido cria e altera (tarefas, artefatos, series e as alteracoes
 * delas), ou nada. Um erro de validacao volta ao agente como resultado da ferramenta, para ele corrigir e chamar de novo.
 * So aceita alterar um `id` que o agente ja viu: a lista curta do prompt ou uma `query_entities` desta sessao. Cada
 * chamada e um lote: as entidades que ele toca ficam ligadas ao passo (`creates`, `updates`).
 */
export function applyChangesTool(
  applier: EntityChangeApplier, store: Pick<RequestStore, "recordStepEntities" | "markFinalized">,
): AgentTool<ApplyChangesInput> {
  return {
    name: "apply_changes",
    writes: true,
    description: [
      "Grava, de uma vez só, tudo o que o pedido cria e altera: tarefas, artefatos de texto, séries e as alterações delas.",
      "Ou o lote inteiro entra, ou nada entra; se for inválido, o motivo volta e você corrige e chama de novo.",
      "Só altera um `id` da lista curta ou de uma `query_entities` desta conversa.",
    ].join("\n"),
    input: applyChangesInput,
    async execute(changes, { owner, task, state, model, idempotency }) {
      // Uma execucao sem passo (a estimativa de um alimento) nao grava na agenda: nao ha a que ligar o que nascesse.
      if (!task.stepId) return { failed: true, text: "Nada foi gravado: esta execução só estima, não grava na agenda. Responda com o que foi pedido." };
      const allowed = allowedOf([]);
      allowEverywhere(allowed, state.knownIds);
      const unknown = [...changes.taskEdits, ...changes.artifactEdits, ...changes.seriesEdits]
        .map((edit) => edit.id).filter((id) => !state.knownIds.has(id));
      if (unknown.length > 0) {
        return {
          failed: true,
          text: `Nada foi gravado: id desconhecido (${unknown.join(", ")}). Só altero o que veio na lista curta ou numa consulta desta conversa; consulte com query_entities.`,
        };
      }

      let prepared: PreparedChanges;
      try {
        prepared = await applier.prepare({
          userId: owner.userId, now: task.now, changes, allowed, writer: artifactModelOf(model.provider, model.model),
        });
      } catch (error) {
        return { failed: true, text: `Nada foi gravado: ${error instanceof Error ? error.message : String(error)}` };
      }
      if (prepared.entities.length === 0) return { failed: true, text: NOTHING_TO_WRITE };

      const written = prepared.entities.map((entity) => ({ kind: entity.kind, id: entity.id, operation: entity.operation }));
      const result = { text: JSON.stringify({ written }), ids: written.map((entity) => entity.id), touched: written, recorded: true };
      await applier.commit(prepared, {
        requestId: task.requestId,
        // O executor roda a ferramenta com o job "aberto" (`keepOpen`): o lote confere, na propria transacao, que o job
        // ainda e deste worker (lease valido, nao cancelado) e nao o encerra; quem o encerra e o worker, no fim da sessao.
        afterWrite: async (tx, { entities, links }) => {
          await store.recordStepEntities(tx, { requestId: task.requestId, stepId: task.stepId, entities });
          // O agente ja disse a que tarefa cada artefato pertence: a ligacao nasce com o lote.
          for (const link of links) {
            await store.markFinalized(tx, { kind: "artifact", id: link.from.id, stepId: task.stepId }, [link]);
          }
          // O resultado da chamada nasce com o lote: a repeticao dela, depois de uma queda, o devolve sem gravar de novo.
          await idempotency.record(tx, result);
        },
      });

      state.touch(written);
      for (const entity of written) state.knownIds.add(entity.id);
      return result;
    },
  };
}
