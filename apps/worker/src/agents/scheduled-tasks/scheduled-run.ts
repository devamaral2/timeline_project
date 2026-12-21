import { lookup } from "node:dns/promises";
import {
  createNodeHttpPort,
  createSubAgentCapability,
  createWebAccessCapability,
  isCatalogProvider,
  type JobContext,
  type JobHandler,
  runAgent,
  RunFailedError,
} from "@repo/agents";
import { SCHEDULED_RUN_KIND } from "@repo/agents/store";
import { agentRunUpdateDataSchemas, parseAgentRunPayload } from "@repo/contracts/agent-runs";
import { scheduleSchema } from "@repo/contracts/schemas";
import type { ChoiceCompletion } from "@repo/routing";
import { type AgentWorkspace, artifactModelOf, TIME_ZONE } from "@repo/domain";
import { createDomainCapability } from "../domain-capability/domain-capability";
import { storeRunUpdates } from "../domain-capability/store-run-updates";
import { type AgentModelConfig, resolveConfiguredModel } from "../structured-completion/structured-completion";
import { refusalOf } from "../sensitive-data/sensitive-data";
import { scheduledRunInstructions } from "./scheduled-run-prompts";
import { contentRecorder, createContentCheck, createInjectionTripwire, PromptInjectionError } from "../injection-guard/guard";
import { createFreeModel } from "../free-model/free-model";

export { SCHEDULED_RUN_KIND };

export interface ScheduledRunHandlerOptions {
  workspace: AgentWorkspace;
  /** O modelo do ambiente do worker (`AGENT_LLM_PROVIDER`, `AGENT_LLM_MODEL`), o mesmo do agente geral. */
  agent?: AgentModelConfig;
  /** O modelo barato na nuvem que confere o conteudo de fora (spec #432). Sem valor, o conteudo de fora fica retido. */
  freeModel?: ChoiceCompletion;
}

/** Os enderecos de um nome, todos: o guard de SSRF do `web-access` confere cada um antes de a conexao sair. */
const resolveAddresses = async (hostname: string): Promise<string[]> => (await lookup(hostname, { all: true })).map((entry) => entry.address);

/**
 * Uma falha que repetir nao muda (a tarefa sem instrucao, o modelo que nao esta configurado): a execucao falha sem nova
 * tentativa do job e e marcada `meta.noRetry`, que o varredor le para nao armar a nova tentativa da tarefa.
 */
async function refuse(context: JobContext, message: string): Promise<never> {
  await context.store.runs.setMeta(context.run.id, { noRetry: true });
  throw new RunFailedError(message, false);
}

/**
 * O handler da execucao agendada (ADR 0036, sobre o `agents.db`): le a instrucao em `agents.config.instruction` e a roda com o
 * perfil do agente geral, a capability de dominio (que grava `created_by_run_id` e registra `entity.touched`) e a web, sem
 * MCP. A execucao roda na conta de quem e a tarefa: nao ha dono de ferramenta a conferir. Retomada e cancelamento
 * sao os do `runAgent`; criar a execucao, avancar o horario e a nova tentativa sao do varredor.
 */
export function createScheduledRunHandler(options: ScheduledRunHandlerOptions): JobHandler {
  return async (context) => {
    const { store, run, fence, signal } = context;
    const payload = parseAgentRunPayload(SCHEDULED_RUN_KIND, run.payload);
    if (!payload?.success) return refuse(context, `The scheduled run payload is invalid: ${payload ? payload.error.message : "unknown kind"}`);
    const { trigger, attempt, scheduledFor } = payload.data as { trigger: "schedule" | "retry" | "manual"; attempt: number; scheduledFor: string | null };

    const agent = run.agentId ? await store.agents.get(run.agentId, run.userId) : undefined;
    if (!agent) return refuse(context, "The scheduled task of this run no longer exists");
    const instruction = (agent.config as { instruction?: unknown } | null)?.instruction;
    if (typeof instruction !== "string" || instruction.trim() === "") {
      return refuse(context, `The scheduled task "${agent.name}" has no instruction: its agent config needs a non-empty "instruction"`);
    }

    // A instrucao vira o pedido e o nome entra no prompt de sistema: os dois passam pelo sanitizador (#446).
    const refusal = refusalOf(agent.name, instruction);
    if (refusal !== undefined) return refuse(context, refusal);

    let resolved: Awaited<ReturnType<typeof resolveConfiguredModel>>;
    try {
      resolved = await resolveConfiguredModel(options.agent ?? {});
    } catch (error) {
      return refuse(context, error instanceof Error ? error.message : String(error));
    }

    // O fuso da tarefa diz o "agora" por extenso; sem ele legivel, o do produto.
    const stored = run.agentId ? await store.schedules.get(run.agentId, run.userId) : undefined;
    const timeZone = scheduleSchema.safeParse(stored?.schedule).data?.timeZone ?? TIME_ZONE;

    const domain = createDomainCapability({
      workspace: options.workspace,
      userId: run.userId,
      runId: run.id,
      projectId: run.projectId ?? undefined,
      model: options.agent?.provider && options.agent.model ? artifactModelOf(options.agent.provider, options.agent.model) : undefined,
      updates: storeRunUpdates({ store, runId: run.id, fence }),
    });
    // A web passa pela conferencia de conteudo antes do modelo: no primeiro sim de prompt injection a execucao para.
    const tripwire = createInjectionTripwire(createContentCheck({ model: options.freeModel ?? createFreeModel() }), {
      runId: run.id,
      record: contentRecorder({ store, runId: run.id, fence }),
    });
    const web = tripwire.guard(createWebAccessCapability({ http: createNodeHttpPort(), lookup: resolveAddresses }), "web");
    // O sub-agente delega pesquisa na web; nao escreve no dominio (so o agente da execucao escreve).
    const subAgent = createSubAgentCapability({ model: resolved.model, streamFn: resolved.streamFn, capabilities: [web], allow: [web.name] });

    const agentRun = runAgent({
      store,
      runId: run.id,
      fence,
      signal: AbortSignal.any([signal, tripwire.signal]),
      model: resolved.model,
      streamFn: resolved.streamFn,
      instructions: scheduledRunInstructions({
        name: agent.name,
        now: run.createdAt,
        timeZone,
        trigger,
        attempt,
        scheduledFor: scheduledFor ? new Date(scheduledFor) : null,
      }),
      capabilities: [domain, web, subAgent],
      active: [domain.name, web.name, subAgent.name],
      prompt: instruction,
    });
    // Parada por prompt injection: nem o job nem o varredor tentam de novo (a mesma pagina daria o mesmo, no horario errado).
    const result = await agentRun.catch(async (error: unknown) => {
      if (error instanceof PromptInjectionError) await store.runs.setMeta(run.id, { noRetry: true });
      throw error;
    });

    // Quanto custou, para o rastro da execucao (so provedores do catalogo: o modelo roteirizado dos testes fica de fora).
    const { provider, model } = options.agent ?? {};
    if (provider && model && isCatalogProvider(provider)) {
      const usage = agentRunUpdateDataSchemas.usage.parse({
        provider,
        model,
        inputTokens: result.usage.input,
        outputTokens: result.usage.output,
        costUsd: result.usage.cost,
      });
      await store.log.append(run.id, [{ type: "usage", payload: usage }], fence);
    }
    return { text: result.text, attempt };
  };
}
