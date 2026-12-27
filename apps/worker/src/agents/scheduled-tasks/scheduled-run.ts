import { sanitizeEntries } from "@repo/sanitizer";
import { lookup } from "node:dns/promises";
import { type AgentCapability, createNodeHttpPort, createWebAccessCapability, type JobContext, type JobHandler, RunFailedError, runAgent, streamAtEffort } from "@repo/agents";
import { frameContent } from "@repo/runtime/content-frame";
import { type AgentSchedule, runOriginPort, SCHEDULED_RUN_KIND } from "@repo/agents/store";
import { allowsMcpServer } from "@repo/contracts";
import { agentRunUpdateDataSchemas, parseAgentRunPayload } from "@repo/contracts/agent-runs";
import { scheduleSchema } from "@repo/contracts/schemas";
import { type AgentWorkspace, artifactModelOf, type ExternalWriteRequestStore, type PersonAgentStore, readPersonAgents, TIME_ZONE } from "@repo/domain";
import type { ChoiceCompletion } from "@repo/routing";
import { createDomainCapability } from "../domain-capability/domain-capability";
import { storeRunUpdates } from "../domain-capability/store-run-updates";
import { createWriteApproval } from "../external-writes/approval";
import type { GeneralAgentEnvironment } from "../general-agent/environment";
import { createMcpCapability, type McpUpdate } from "../general-agent/mcp/capability";
import { contentRecorder, createContentCheck, createInjectionTripwire, type InternetSource, PromptInjectionError } from "../injection-guard/guard";
import { checkerModel } from "../model-choice/checker";
import { createHelper } from "../model-choice/helper";
import { type PersonRunOptions, withPersonModel } from "../model-choice/person-run";
import { maskCapability, type RunKeys, VaultKeyRefusedError, withRunKeys } from "../run-keys/run-keys";
import { refusalOf } from "../sensitive-data/sensitive-data";
import { scheduledRunInstructions } from "./scheduled-run-prompts";

export { SCHEDULED_RUN_KIND };

export interface ScheduledRunHandlerOptions extends PersonRunOptions {
  workspace: AgentWorkspace;
  /** O modelo barato na nuvem que confere o conteudo de fora (spec #432). Sem valor, o conteudo de fora fica retido. */
  freeModel?: ChoiceCompletion;
  /**
   * Outras ferramentas que usam a chave da pessoa numa execucao agendada, cada uma com a origem do que ela devolve, para a
   * conferencia de conteudo. Hoje nenhuma em producao (o Gmail nao entra na agendada); quem trouxer uma a monta aqui, com a
   * porta desta execucao.
   */
  keyedCapabilities?: (keys: RunKeys) => readonly { capability: AgentCapability; source: InternetSource }[];
  /** Os servidores de `config/mcp.json` e a regra das escritas (ADR 0095). Sem eles a agendada nao tem MCP externo. */
  generalAgent?: Pick<GeneralAgentEnvironment, "mcp" | "externalWrites">;
  /** Onde a escrita que pergunta vira pedido; sem ele, fica retida. */
  writeRequests?: Pick<ExternalWriteRequestStore, "create" | "list">;
  /** Os agentes da pessoa, para a tarefa que um deles criou nao escrever num servico que ele nao usa (ADR 0096). */
  personAgents?: PersonAgentStore;
}

/**
 * Que servicos a tarefa usa: a que um agente da pessoa criou, so os que ele usa agora. O agente removido nao libera nenhum, para
 * remover nao valer mais que desligar. A que ela criou, ou a Conversa, usa todos.
 */
async function allowedServices({ personAgents }: ScheduledRunHandlerOptions, userId: string, schedule: AgentSchedule | undefined): Promise<(server: string) => boolean> {
  const creator = schedule?.meta.createdByAgentId;
  if (typeof creator !== "string") return () => true;
  const agent = personAgents && (await readPersonAgents(personAgents, userId)).agents.find(({ id }) => id === creator);
  if (!agent?.access) return () => false;
  const { access, features } = agent;
  return (server) => allowsMcpServer(access, features, server);
}

/**
 * Os MCPs que escrevem com a chave da pessoa (hoje o GitHub), sob a regra: o que e livre sai, o que pergunta vira pedido e a
 * execucao segue. Sem a chave a pessoa nao os ligou, e isso nao e aviso no log.
 */
async function writingServices(options: ScheduledRunHandlerOptions, context: Parameters<JobHandler>[0], keys: RunKeys, signal: AbortSignal, allows: (server: string) => boolean) {
  const { store, run, fence } = context;
  const environment = options.generalAgent;
  const runtime = environment?.mcp;
  if (!runtime) return { capability: undefined, refused: [] };
  const specs = [...runtime.specs.values()].filter((spec) => allows(spec.name));
  const append = async ({ type, ...data }: McpUpdate | ({ type: "external.write" } & Record<string, unknown>)) => {
    const payload = agentRunUpdateDataSchemas[type].parse(data);
    await store.log.append(run.id, sanitizeEntries([{ type, payload }]), fence);
  };
  const updates: McpUpdate[] = [];
  const requests = options.writeRequests;
  const capability = await createMcpCapability({
    servers: specs.filter((spec) => spec.vaultKey && !spec.readOnly),
    keys,
    cache: runtime.cache,
    connectTimeoutMs: runtime.connectTimeoutMs,
    signal,
    onUpdate: (update) => updates.push(update),
    // A chave recusada nao derruba a tarefa que talvez nem precise do servico: ela segue sem as ferramentas e sabendo.
    tolerateRefusedKey: true,
    writes: {
      permissions: environment.externalWrites?.permissionsOf?.(run.userId),
      githubApiUrl: environment.externalWrites?.githubApiUrl,
      onWrite: (entry) => append({ type: "external.write", ...entry }),
      ...(requests
        ? {
            ask: createWriteApproval({
              requests,
              run,
              // Uma execucao nova recomecaria o modelo, que nao repete os parametros letra por letra e pediria duas vezes.
              onRequest: () => store.runs.setMeta(run.id, { noRetry: true }),
              origin: () => runOriginPort(store.runs, run.id, run.userId).current(),
            }),
          }
        : {}),
    },
  });
  for (const update of updates) {
    if (update.type !== "capability.unavailable" || update.reason !== "not_connected") await append(update);
  }
  // O aviso e texto do produto: o nome do servico sai do catalogo de chaves, nunca do que ele respondeu.
  const refused = specs.flatMap((spec) =>
      spec.vaultKey && updates.some((update) => update.type === "capability.unavailable" && update.name === `mcp:${spec.name}` && update.reason === "key_refused")
        ? [new VaultKeyRefusedError(spec.vaultKey).message]
        : [],
    );
  if (capability.tools?.length) return { capability, refused };
  await capability.dispose?.();
  return { capability: undefined, refused };
}

/** O erro do modelo (sem chave, recusada, fora do catalogo, o gratis indisponivel ou no teto de passos): repetir nao muda. */
const isModelError = (error: unknown) => error instanceof RunFailedError && /^(model|free)_[a-z_]+:/.test(error.message);

/** Os enderecos de um nome, todos: o guard de SSRF do `web-access` confere cada um antes de a conexao sair. */
const resolveAddresses = async (hostname: string): Promise<string[]> => (await lookup(hostname, { all: true })).map((entry) => entry.address);

/**
 * Uma falha que repetir nao muda (a tarefa sem instrucao, o modelo padrao sem chave): a execucao falha sem nova
 * tentativa do job e e marcada `meta.noRetry`, que o varredor le para nao armar a nova tentativa da tarefa.
 */
async function refuse(context: JobContext, message: string): Promise<never> {
  await context.store.runs.setMeta(context.run.id, { noRetry: true });
  throw new RunFailedError(message, false);
}

/**
 * O handler da execucao agendada (ADR 0036, sobre o `agents.db`): le a instrucao em `agents.config.instruction` e a roda com o
 * perfil do agente geral, a capability de dominio (que grava `created_by_run_id` e registra `entity.touched`), a web e, com
 * a chave dela, os MCPs que escrevem (sob a regra da ADR 0095). A execucao roda na conta de quem e a tarefa: nao ha dono de
 * ferramenta a conferir. Retomada e cancelamento
 * sao os do `runAgent`; criar a execucao, avancar o horario e a nova tentativa sao do varredor.
 */
export function createScheduledRunHandler(options: ScheduledRunHandlerOptions): JobHandler {
  return async (context) => {
    const { store, run, fence, signal } = context;
    const payload = parseAgentRunPayload(SCHEDULED_RUN_KIND, run.payload);
    if (!payload?.success) return refuse(context, `The scheduled run payload is invalid: ${payload ? payload.error.message : "unknown kind"}`);
    const { trigger, attempt, scheduledFor, instruction: askedInstruction } = payload.data as {
      trigger: "schedule" | "retry" | "manual";
      attempt: number;
      scheduledFor: string | null;
      instruction?: string;
    };

    const agent = run.agentId ? await store.agents.get(run.agentId, run.userId) : undefined;
    if (!agent) return refuse(context, "The scheduled task of this run no longer exists");
    const storedInstruction = (agent.config as { instruction?: unknown } | null)?.instruction;
    // O "Executar agora" roda a instrucao que a pessoa clicou; o horario marcado le a instrucao atual da tarefa.
    const instruction = trigger === "manual" && typeof askedInstruction === "string" ? askedInstruction : storedInstruction;
    if (typeof instruction !== "string" || instruction.trim() === "") {
      return refuse(context, `The scheduled task "${agent.name}" has no instruction: its agent config needs a non-empty "instruction"`);
    }

    // A instrucao vira o pedido e o nome vai junto, como conteudo: os dois chegam ao modelo e passam pelo sanitizador (#446).
    const refusal = refusalOf(agent.name, instruction);
    if (refusal !== undefined) return refuse(context, refusal);

    // O fuso da tarefa diz o "agora" por extenso; sem ele legivel, o do produto.
    const stored = run.agentId ? await store.schedules.get(run.agentId, run.userId) : undefined;
    // A execucao do horario que ficou na fila e a tarefa passou a aguardar ativacao: so o "Executar agora" da pessoa roda (ADR 0081).
    if (stored?.enabled === false && trigger !== "manual") return refuse(context, `The scheduled task "${agent.name}" is waiting for activation`);
    const allows = await allowedServices(options, run.userId, stored);
    const timeZone = scheduleSchema.safeParse(stored?.schedule).data?.timeZone ?? TIME_ZONE;

    try {
      // O modelo e o padrao de quem e a tarefa e as chaves sao dela (`run.userId`): saem da memoria quando o laco acaba.
      return await withPersonModel(options, context, async ({ model, choice, keys, signal: keyedSignal }) => {
        const streamFn = await streamAtEffort({ ...model, effort: choice.effort });
        // A web e o que o dominio devolve passam pela conferencia de conteudo antes do modelo: no primeiro sim de prompt injection a
        // execucao para.
        const tripwire = createInjectionTripwire(createContentCheck({ model: checkerModel(options, run.userId, keys) }), {
          runId: run.id,
          record: contentRecorder({ store, runId: run.id, fence, mask: keys.mask }),
        });
        const domain = tripwire.guard(
          maskCapability(
            createDomainCapability({
              workspace: options.workspace,
              userId: run.userId,
              runId: run.id,
              projectId: run.projectId ?? undefined,
              model: artifactModelOf(choice.provider, choice.model),
              updates: storeRunUpdates({ store, runId: run.id, fence }),
              origins: runOriginPort(store.runs, run.id, run.userId),
            }),
            keys.mask,
          ),
          "app",
        );
        const web = tripwire.guard(createWebAccessCapability({ http: createNodeHttpPort(), lookup: resolveAddresses }), "web");
        // O sub-agente delega pesquisa na web; nao escreve no dominio (so o agente da execucao escreve).
        const helper = createHelper({ models: options.models, userId: run.userId, keys });
        const subAgent = helper.capability({ model: model.model, streamFn }, [web]);

        // Quem usa uma chave chama um servico de fora: tambem passa pela conferencia, com a mascara por dentro.
        const keyed = (options.keyedCapabilities?.(keys) ?? []).map(({ capability, source }) => tripwire.guard(maskCapability(capability, keys.mask), source));
        const { capability: external, refused: refusedKeys } = await writingServices(options, context, keys, AbortSignal.any([keyedSignal, tripwire.signal]), allows);
        // O sub-agente nao os alcanca: so o agente da execucao escreve.
        if (external) keyed.push(tripwire.guard(external, "mcp"));
        const setup = {
          model: model.model,
          streamFn,
          instructions: scheduledRunInstructions({
            now: run.createdAt,
            timeZone,
            trigger,
            attempt,
            scheduledFor: scheduledFor ? new Date(scheduledFor) : null,
            refusedKeys,
          }),
          capabilities: [domain, web, subAgent, ...keyed],
          active: [domain.name, web.name, subAgent.name, ...keyed.map((capability) => capability.name)],
          context: frameContent("nome da tarefa agendada", agent.name),
          prompt: instruction,
        };
        const result = await runAgent({
          ...withRunKeys(setup, keys),
          store,
          runId: run.id,
          fence,
          signal: AbortSignal.any([keyedSignal, tripwire.signal, helper.signal]),
        }).finally(() => external?.dispose?.());

        // Quanto custou, para o rastro da execucao.
        const usage = agentRunUpdateDataSchemas.usage.parse({
          provider: choice.provider,
          model: choice.model,
          inputTokens: result.usage.input,
          outputTokens: result.usage.output,
          costUsd: result.usage.cost,
        });
        await store.log.append(run.id, sanitizeEntries([{ type: "usage", payload: usage }]), fence);
        return { text: result.text, attempt };
      });
    } catch (error) {
      // Uma pagina com prompt injection daria o mesmo, no horario errado, e o modelo ou a chave da pessoa nao mudam sozinhos: nem o
      // job nem o varredor tentam de novo.
      if (error instanceof PromptInjectionError || error instanceof VaultKeyRefusedError || isModelError(error)) {
        await store.runs.setMeta(run.id, { noRetry: true });
      }
      throw error;
    }
  };
}
