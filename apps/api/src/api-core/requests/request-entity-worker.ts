import { artifactModelOf, type ArtifactModel } from "../../domain";
import type { EntityBatchWriter, ProjectQuery, ScopedSqlQuery } from "../../domain/ports";
import { AgentRunCancelledError } from "../agent/errors/agent.errors";
import type { CreateTaskUseCase } from "../tasks/create-task.usecase";
import { allowEverywhere, allowedOf, EntityChangeApplier, type AllowedIds, type StepRepositories } from "./entity-change-applier";
import { entityOutput, type EntityOutput } from "./request-agent-schemas";
import { describeEntityRequest, type RequestAgentRunner } from "./request-agent-runner";
import type { EditCandidate } from "./request-candidates";
import type { Places } from "./request-entity-changes";
import { runStep, StepFailure, type StepPayload } from "./request-step-common";
import { ENTITY_AGENT } from "./request-steps";
import { askedAt, type RequestRecord, type RequestStore, type StepRecord } from "./request-store";

export type { StepRepositories } from "./entity-change-applier";

type Lookup = { columns: string[]; rows: unknown[][] };

/** Todo texto de celula que pareca um id: so estes, e os candidatos, podem ser alvo de uma alteracao. */
function idsIn(lookup: Lookup): string[] {
  return lookup.rows.flat().flatMap((cell) => (typeof cell === "string" ? [cell.trim()] : []));
}

/** Quantas trocas anteriores da conversa o agente de escrita le. */
const MAX_HISTORY_PRIOR_TURNS = 10;

/**
 * O passo do agente unico de escrita do chat. O JEV so disse que o pedido cria ou atualiza entidades; o agente
 * recebe o pedido e a lista curta do que ja existe e decide tudo: as tarefas, os artefatos de texto e as series
 * novas, o que muda no que ja existe, e a que tarefa cada artefato novo pertence. Se o que ele precisa alterar nao
 * esta na lista, pede UMA consulta de leitura e e chamado de novo com o resultado.
 *
 * O servidor valida, prepara tudo numa sessao so e grava num unico lote, junto com o registro do passo: ou o pedido
 * inteiro entra, ou nada entra. So aceita alterar ids que vieram dos candidatos ou da consulta. Nunca pergunta:
 * falha vira passo vermelho com codigo.
 */
export class RequestEntityWorker {
  constructor(
    private readonly deps: {
      store: RequestStore;
      runner: RequestAgentRunner;
      batchWriter: EntityBatchWriter;
      repositories: StepRepositories;
      createTask: CreateTaskUseCase;
      sql: ScopedSqlQuery;
      projects: Pick<ProjectQuery, "list">;
      places?: Places;
      /** Pede a transcrição de um vídeo do YouTube para a pessoa e devolve o id do documento dele. */
      transcribe?: (url: string, userId: string) => Promise<string>;
    },
  ) {}

  async run(payload: StepPayload, signal?: AbortSignal): Promise<void> {
    const { store } = this.deps;
    const applier = new EntityChangeApplier(this.deps);
    await runStep(store, payload, signal, async ({ request, step, timings }) => {
      const started = performance.now();
      const catalog = await this.deps.projects.list(request.userId);
      const { output, allowed, lookedUp, writer } = await this.gather(request, step, catalog.map((item) => item.name), signal);
      const prepared = await applier.prepare({ userId: request.userId, now: askedAt(request), changes: output, allowed, writer });
      const { entities } = prepared;
      timings.total = Math.round(performance.now() - started);
      if (signal?.aborted) throw new AgentRunCancelledError();
      // Nada a gravar: o que ele procurava nao apareceu na consulta, a mudanca pedida nao muda nada, ou nao havia o que criar.
      if (entities.length === 0) throw new StepFailure(lookedUp ? "not_found" : asksChange(output) ? "nothing_to_change" : "empty");

      await applier.commit(prepared, {
        requestId: request.id,
        afterWrite: async (tx, { links }) => {
          await store.recordStepSuccess(tx, { requestId: request.id, stepId: step.id, entities, timings });
          // O agente ja disse a que tarefa cada artefato pertence: a ligacao nasce com o lote.
          for (const link of links) {
            await store.markFinalized(tx, { kind: "artifact", id: link.from.id, stepId: step.id }, [link]);
          }
        },
      });
    });
  }

  /** Pergunta ao agente; se ele pediu uma consulta, executa e pergunta de novo (uma rodada extra, no maximo). */
  private async gather(
    request: RequestRecord, step: StepRecord, projectNames: readonly string[], signal?: AbortSignal,
  ): Promise<{ output: EntityOutput; allowed: AllowedIds; lookedUp: boolean; writer: ArtifactModel | undefined }> {
    const candidates: readonly EditCandidate[] = step.input?.candidates ?? [];
    const allowed = allowedOf(candidates);
    // Numa conversa, o agente le o que veio antes: "e a retro?" so faz sentido com a mensagem anterior.
    const history = await this.deps.store.priorTurns(request, MAX_HISTORY_PRIOR_TURNS);
    const ask = (lookup?: Lookup) => this.deps.runner.run({
      agent: ENTITY_AGENT, now: askedAt(request), schema: entityOutput, signal, stepId: step.id, model: request.model,
      user: describeEntityRequest(request.prompt, request.context, candidates, lookup, history, projectNames),
    });

    let { value, modelName } = await ask();
    const lookedUp = value.query !== null;
    if (value.query) {
      const outcome = await this.deps.sql.run({ userId: request.userId, sql: value.query.sql });
      if (!outcome.ok) throw new StepFailure("query_rejected");
      allowEverywhere(allowed, idsIn(outcome));
      ({ value, modelName } = await ask(outcome));
    }
    const unknown = value.taskEdits.some((edit) => !allowed.tasks.has(edit.id))
      || value.artifactEdits.some((edit) => !allowed.artifacts.has(edit.id))
      || value.seriesEdits.some((edit) => !allowed.series.has(edit.id));
    if (unknown) throw new StepFailure("target_unknown");
    // Com a escolha do pedido, vale o que a pessoa viu no seletor; sem ela, quem responde e o modelo do servidor, no OpenRouter.
    const writer = artifactModelOf(request.model?.provider ?? "openrouter", request.model?.model ?? modelName);
    return { output: value, allowed, lookedUp, writer };
  }
}

/** O agente propos alguma alteracao (que pode nao ter mudado nada), e nao so criacoes. */
function asksChange(output: EntityOutput): boolean {
  return output.taskEdits.length + output.artifactEdits.length + output.seriesEdits.length > 0;
}
