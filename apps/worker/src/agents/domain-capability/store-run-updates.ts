import { sanitizeEntries } from "@repo/sanitizer";
import type { JobFence } from "@repo/agents";
import type { AgentsStore } from "@repo/agents/store";
import { agentRunUpdateDataSchemas } from "@repo/contracts/agent-runs";
import type { RunUpdatesPort, TouchedEntity } from "./run-updates-port";

export interface StoreRunUpdatesOptions {
  store: AgentsStore;
  /** A execucao a que a porta pertence: uma porta por job, porque ela leva a posse dele. */
  runId: string;
  /** A posse do job que roda a execucao: toda escrita a confere, e o worker que a perdeu nao grava. Sem ela (testes), nao confere. */
  fence?: JobFence;
}

const PAGE = 500;

/** O que identifica uma entidade tocada no log: a mesma entidade com a mesma operacao nao se registra duas vezes. */
const identity = (entity: Pick<TouchedEntity, "kind" | "id" | "operation">) => `${entity.kind}:${entity.id}:${entity.operation}`;

/**
 * A porta `RunUpdatesPort` da capability de dominio sobre o log da execucao no `agents.db`: cada entidade que uma ferramenta
 * tocou vira uma atualizacao `entity.touched`, na ordem, com a posse do job (`LeaseLostError` para o worker que a perdeu).
 *
 * A chamada que se repete (o retry depois de uma queda entre gravar em `app.db` e registrar, o worker que retoma) nao
 * acrescenta nada. O contrato da atualizacao e estrito e nao tem lugar para o `toolCallId`, entao a chave de dedupe e o que
 * esta gravado: `(tipo, id, operacao)` da entidade, lida do log uma vez e mantida em memoria. Uma repeticao da chamada toca
 * as mesmas entidades (a capability devolve as ja criadas), e e por isso que a chave da entidade basta; quem le o log ainda
 * ve cada entidade uma vez so por operacao. Chamadas ao mesmo tempo se enfileiram.
 */
export function storeRunUpdates(options: StoreRunUpdatesOptions): RunUpdatesPort {
  const { store, runId, fence } = options;
  let seen: Promise<Set<string>> | undefined;
  let chain: Promise<unknown> = Promise.resolve();

  async function loadSeen(): Promise<Set<string>> {
    const keys = new Set<string>();
    for (let afterSeq = 0; ; ) {
      const page = await store.log.read(runId, { afterSeq, limit: PAGE });
      for (const entry of page) {
        if (entry.type === "entity.touched") keys.add(identity(entry.payload as TouchedEntity));
      }
      if (page.length < PAGE) return keys;
      afterSeq = page[page.length - 1]?.seq ?? afterSeq;
    }
  }

  async function record(entities: readonly TouchedEntity[]): Promise<void> {
    seen ??= loadSeen().catch((error: unknown) => {
      seen = undefined;
      throw error;
    });
    const keys = await seen;
    const fresh: TouchedEntity[] = [];
    const batch = new Set<string>();
    for (const entity of entities) {
      const key = identity(entity);
      if (keys.has(key) || batch.has(key)) continue;
      batch.add(key);
      fresh.push(entity);
    }
    if (fresh.length === 0) return;
    // Nada e gravado se alguma recusa: o contrato confere o que a porta deixa solto (o `artifactType` e um texto la).
    const payloads = fresh.map((entity) => {
      const parsed = agentRunUpdateDataSchemas["entity.touched"].safeParse(entity);
      if (!parsed.success) throw new Error(`Invalid entity.touched update: ${parsed.error.message}`);
      return parsed.data;
    });
    await store.log.append(
      runId,
      sanitizeEntries(payloads.map((payload) => ({ type: "entity.touched", payload }))),
      fence,
    );
    for (const key of batch) keys.add(key);
  }

  return {
    recordTouched(input) {
      if (input.runId !== runId) return Promise.reject(new Error(`recordTouched for the run ${input.runId} on the port of ${runId}`));
      const done = chain.then(() => record(input.entities));
      chain = done.catch(() => undefined);
      return done;
    },
  };
}
