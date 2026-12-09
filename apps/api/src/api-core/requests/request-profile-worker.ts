import type { AgentProfileName } from "@repo/contracts";
import { isScheduledRunKind } from "../../domain/agent-status";
import type { ProjectQuery } from "../../domain/ports";
import type { AgentExecutor, AgentRunResult } from "../agents/agent-executor";
import { profileAllows, type AgentProfile } from "../agents/agent-profile";
import { AgentRunCancelledError } from "../agent/errors/agent.errors";
import { formatNow, isoNow } from "../agent/time";
import { describeEntityRequest } from "./request-agent-runner";
import type { EditCandidate } from "./request-candidates";
import { runStep, StepFailure, type StepPayload } from "./request-step-common";
import { profileOf } from "./request-steps";
import { askedAt, type RequestStore } from "./request-store";

/** As paginas que o agente leu e a resposta nao cita ficam ao pe dela: a fonte de um numero nunca some. */
function withSources(response: string, sources: readonly string[]): string {
  const missing = sources.filter((url) => !response.includes(url));
  return missing.length === 0 ? response : [response, "", ...missing.map((url) => `Fonte: ${url}`)].join("\n");
}

/**
 * O passo de um agente de perfil (spec #321, ADR 0038): o turno roda numa sessao do pi, com as ferramentas do perfil,
 * em vez de uma chamada ao modelo por etapa. A resposta em texto vira a mensagem do turno e o que as ferramentas de
 * escrita gravaram ja esta ligado ao passo (`creates`, `updates`); este worker so fecha o passo. Um teto estourado
 * falha o passo com o motivo, sem cair no agente `geral`. Nunca pergunta.
 */
export class RequestProfileWorker {
  constructor(
    private readonly deps: {
      store: RequestStore;
      executor: AgentExecutor;
      /** O perfil que o passo diz executar. */
      profile: (name: AgentProfileName) => AgentProfile;
      projects: Pick<ProjectQuery, "list">;
      /** O dono das integracoes: os perfis dele recusam as outras contas. */
      ownerUserId?: string;
    },
  ) {}

  async run(payload: StepPayload, signal?: AbortSignal): Promise<void> {
    const { store, executor } = this.deps;
    await runStep(store, payload, signal, async ({ request, step, timings }) => {
      const name = profileOf(step.agent);
      if (!name) throw new StepFailure("internal");
      const profile = this.deps.profile(name);
      if (!profileAllows(profile, request.userId, this.deps.ownerUserId)) throw new StepFailure("forbidden");

      const candidates: readonly EditCandidate[] = step.input?.candidates ?? [];
      const projects = (await this.deps.projects.list(request.userId)).map((project) => project.name);
      const now = askedAt(request);
      // A conversa anterior ja esta na sessao do pi: o prompt traz so o que muda a cada pedido.
      const prompt = [
        `Agora: ${formatNow(now)} (${isoNow(now)}, fuso America/Sao_Paulo, -03:00)`,
        "",
        describeEntityRequest(request.prompt, request.context, candidates, undefined, [], projects),
      ].join("\n");

      const started = performance.now();
      const result = await executor.run({
        profile,
        owner: { userId: request.userId },
        task: {
          id: request.id, requestId: request.id, stepId: step.id, now,
          ...(request.turnId ? { turnId: request.turnId } : {}),
          ...(isScheduledRunKind(request.kind) ? { scheduledRun: true } : {}),
        },
        prompt,
        ...(request.model ? { selection: request.model } : {}),
        knownIds: candidates.map((candidate) => candidate.id),
        signal,
        onTrace: (event) => {
          const at = new Date().toISOString();
          if (event.type === "thinking") void store.recordThought(step.id, { text: event.text, at }).catch(() => {});
          else if (event.type === "tool_end") void store.recordStepEvent(step.id, { type: "tool", tool: event.tool, failed: event.failed, at }).catch(() => {});
          else if (event.type === "compaction") void store.recordStepEvent(step.id, { type: "compaction", at }).catch(() => {});
        },
      });
      timings.total = Math.round(performance.now() - started);
      await store.recordUsage(step.id, { input: result.usage.input, output: result.usage.output });
      if (signal?.aborted || result.status === "cancelled") throw new AgentRunCancelledError();
      this.assertCompleted(result, step.id);

      // Nada gravado nem respondido: o agente nao fez nada do que o pedido pedia.
      if (result.touched.length === 0 && !result.response) throw new StepFailure("empty");
      if (result.response) await store.recordStepAnswer(step.id, withSources(result.response, result.sources ?? []));
      await store.recordStepSuccess(undefined, { requestId: request.id, stepId: step.id, entities: [], timings });
    });
  }

  /** Um agente que nao terminou falha o passo com o motivo no codigo; a causa detalhada fica no log do servidor. */
  private assertCompleted(result: AgentRunResult, stepId: string): void {
    if (result.status === "completed" || !result.failure) return;
    console.warn(`[requests] agente do passo ${stepId} nao terminou (${result.failure.code}): ${result.failure.message}`);
    throw new StepFailure(result.failure.code === "unavailable" ? "unavailable" : `agent_${result.failure.code}`);
  }
}
