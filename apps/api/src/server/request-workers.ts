import type { AgentProfileName } from "@repo/contracts";
import type { EntityBatchWriter, RecurrenceRepository, ScopedSqlQuery, TaskRepository, ProjectQuery } from "../domain/ports";
import type { ArtifactRepository, FoodGenerationRepository } from "../domain/ports";
import { loadAgentProfile, type AgentProfile } from "../api-core/agents/agent-profile";
import { ToolCatalog } from "../api-core/agents/agent-tool";
import { applyChangesTool } from "../api-core/agents/tools/apply-changes.tool";
import { queryEntitiesTool } from "../api-core/agents/tools/query-entities.tool";
import { EntityChangeApplier } from "../api-core/requests/entity-change-applier";
import { PROFILE_STEP_AGENTS } from "../api-core/requests/request-steps";
import { RequestProfileWorker } from "../api-core/requests/request-profile-worker";
import { fetchPageTool, webSearchTool } from "../api-core/agents/tools/web.tool";
import { PiAgentExecutor, type PiAgentExecutorDeps } from "../infrastructure/pi/pi-agent-executor";
import { PiStructuredCompletionGateway } from "../infrastructure/pi/pi-structured-completion.gateway";
import { PiFoodParsingGateway } from "../infrastructure/pi/pi-food-parsing.gateway";
import { TavilyWebSearch } from "../infrastructure/web-search/tavily-web-search";
import { SqliteAgentToolLedger } from "../infrastructure/persistence/agent-sessions/sqlite-agent-tool-ledger";
import { SqliteAgentSessionStore } from "../infrastructure/persistence/agent-sessions/sqlite-agent-session.store";
import { AgentFileArtifactsReconciler } from "../api-core/agent/config/agent-file-artifacts.reconciler";
import { AgentFilesService } from "../api-core/agent/config/agent-files.service";
import type { StructuredCompletionGateway } from "../api-core/agent/gateways/structured-completion.gateway";
import { GenerateFoodUseCase } from "../api-core/artifacts/generate-food.usecase";
import { ArtifactBuilder } from "../api-core/artifacts/services/artifact-builder.service";
import { MaterializeRecurrencesUseCase } from "../api-core/recurrences/materialize-recurrences.usecase";
import { providerKeys } from "../api-core/requests/model-catalog";
import { configModelFor, modelAgendaOwner } from "../api-core/requests/model-config";
import { modelSystemPrompt } from "../api-core/requests/model-prompt";
import { ModelTurnWorker } from "../api-core/requests/model-turn-worker";
import type { CreateScheduledTaskUseCase } from "../api-core/scheduled-tasks/create-scheduled-task.usecase";
import type { ScheduledTasks } from "../api-core/scheduled-tasks/scheduled-tasks";
import { ScheduleFromChat } from "../api-core/scheduled-tasks/schedule-from-chat";
import { ChatTitleWorker } from "../api-core/requests/chat-title-worker";
import { HermesTurnWorker } from "../api-core/requests/hermes-turn-worker";
import type { ConversationActions } from "../api-core/requests/conversation-actions";
import { JevClient } from "../api-core/requests/jev.client";
import { RouterArtifactsReconciler } from "../api-core/requests/jev-router-artifacts";
import { RequestAgentRunner } from "../api-core/requests/request-agent-runner";
import { uiConfig } from "../api-core/requests/request-config";
import { RequestDispatcher } from "../api-core/requests/request-dispatcher";
import { RequestEditTargetWorker } from "../api-core/requests/request-edit-target-worker";
import { RequestEditWorker } from "../api-core/requests/request-edit-worker";
import { RequestEntityWorker } from "../api-core/requests/request-entity-worker";
import { RequestFinalizer } from "../api-core/requests/request-finalizer";
import { RequestOperations } from "../api-core/requests/request-operations";
import { RequestQueryWorker } from "../api-core/requests/request-query-worker";
import type { RequestStore } from "../api-core/requests/request-store";
import { RequestTargetEditWorker } from "../api-core/requests/request-target-edit-worker";
import { VoiceTaskWorker } from "../api-core/requests/voice-task-worker";
import { DailyReadingGate } from "../api-core/tasks/daily-reading.gate";
import { CreateTaskUseCase } from "../api-core/tasks/create-task.usecase";
import { StructuredFoodParsingGateway } from "../api-core/tasks/gateways/structured-food-parsing.gateway";
import { StructuredTaskCommandParsingGateway } from "../api-core/tasks/gateways/structured-task-command-parsing.gateway";
import { PlaceResolver } from "../api-core/tasks/services/place-resolver.service";
import { TRANSCRIPTION_FORMAT_JOB, type TranscriptionRequests } from "../api-core/transcription/transcription-requests";
import { agentRuntimeOf, type ServerEnv } from "../config/env";
import { AgentFilesBootstrap } from "../infrastructure/agent-files/agent-files.bootstrap";
import { HermesClient } from "../infrastructure/hermes/hermes.client";
import type { JobsService } from "../infrastructure/jobs/jobs.service";
import { ModelAgent, type ModelProviderClient } from "../infrastructure/model-agent/model-agent";
import { ClaudeCodeAgent } from "../infrastructure/claude-code/claude-code-agent";
import { claudeCodeEnabled, claudeCodeOwner } from "../infrastructure/claude-code/claude-code-env";
import { AnthropicProvider } from "../infrastructure/model-agent/anthropic-provider";
import { OpenAIProvider } from "../infrastructure/model-agent/openai-provider";
import { OpenRouterProvider } from "../infrastructure/model-agent/openrouter-provider";
import { McpAgendaTools } from "../infrastructure/model-agent/agenda-tools";
import type { SqliteDatabase } from "@repo/sqlite";
import { SqliteCandidateQuery } from "../infrastructure/persistence/requests/sqlite-candidate.query";
import { PhotonPlaceSearchGateway } from "../infrastructure/places/photon-place-search.gateway";
import { agentFileTools } from "../api-core/agents/tools/agent-files.tools";
import { agendaReadTools } from "../api-core/agents/tools/agenda-read.tools";
import { agendaWriteTools } from "../api-core/agents/tools/agenda-writes.tools";
import { whatsAppReadTools } from "../api-core/agents/tools/whatsapp.tools";
import type { WhatsAppReader } from "../api-core/whatsapp/whatsapp-reader";
import { agendaReaders, agendaWriters, type AgendaUseCases } from "./agenda-ports";
import { emailTools, type EmailSummarySaver } from "../api-core/agents/tools/email.tools";
import type { Mailbox } from "../api-core/email/mailbox";
import { GmailMailbox } from "../infrastructure/gmail/gmail-mailbox";
import { FormatTranscriptionUseCase } from "../features/format-transcription/format-transcription.usecase";
import type { RequestTranscriptionUseCase } from "../features/request-transcription/request-transcription.usecase";

/** O modelo da configuracao editavel pertence ao dono configurado no ambiente (ADR 0004). */
const configOwner = (env: ServerEnv) => env.AGENT_CONFIG_OWNER_USER_ID;

/**
 * As skills e agentes como arquivos (ADR 0005): um unico servico com watcher e um
 * unico bootstrap que o inicia e encerra. O composition root e o dono do lifecycle.
 */
export function createAgentFiles(
  env: ServerEnv,
  artifacts: ArtifactRepository,
): { files: AgentFilesService; bootstrap: AgentFilesBootstrap } {
  const files = new AgentFilesService(env.AGENT_FILES_DIR ?? "");
  const artifactsReconciler = new AgentFileArtifactsReconciler(files, artifacts, () => configOwner(env));
  const routerReconciler = new RouterArtifactsReconciler(artifacts, () => configOwner(env));
  return { files, bootstrap: new AgentFilesBootstrap(files, artifactsReconciler, routerReconciler) };
}

/** A porta da Leitura diaria, montada uma vez para o pedido de transcricao e a formatacao. */
export function createDailyReading(deps: {
  cards: ConstructorParameters<typeof DailyReadingGate>[0];
  artifacts: ArtifactRepository;
  artifactBuilder: ArtifactBuilder;
  createTask: CreateTaskUseCase;
  batchWriter: EntityBatchWriter;
  recurrences: MaterializeRecurrencesUseCase;
}): DailyReadingGate {
  return new DailyReadingGate(
    deps.cards,
    deps.artifacts,
    deps.artifactBuilder,
    deps.createTask,
    deps.batchWriter,
    deps.recurrences,
  );
}

/**
 * Quem atende as chamadas estruturadas dos agentes dos passos (spec #321, ticket #327), pela camada de provedores do
 * pi: o modelo fixo do servidor, no OpenRouter, ou o provedor e o modelo que o usuario escolheu, entre os que tem
 * chave neste ambiente. Tem o runtime de modelos dele, separado do dos agentes de perfil.
 */
function stepGateway(env: ServerEnv): StructuredCompletionGateway {
  const fixed = env.OPENROUTER_PROCESS_MODEL ?? env.OPENROUTER_MODEL;
  return new PiStructuredCompletionGateway({
    keys: providerKeys(env), ...(fixed ? { fixed: { provider: "openrouter" as const, model: fixed } } : {}),
  });
}

/**
 * O agente do modo modelo (ADR 0019), com um cliente por provedor que tem
 * chave. Com o token do MCP e o dono configurados, usa as ferramentas da agenda;
 * sem eles, so conversa.
 */
function modelAgent(env: ServerEnv): ModelAgent | undefined {
  const keys = providerKeys(env);
  const providers: Partial<Record<"anthropic" | "openai" | "openrouter", ModelProviderClient>> = {
    ...(keys.anthropic ? { anthropic: new AnthropicProvider(keys.anthropic) } : {}),
    ...(keys.openai ? { openai: new OpenAIProvider(keys.openai) } : {}),
    ...(keys.openrouter ? { openrouter: new OpenRouterProvider(keys.openrouter) } : {}),
  };
  if (Object.keys(providers).length === 0) return undefined;
  const agenda = modelAgendaOwner() !== undefined && env.MCP_URL && env.MCP_TOKEN
    ? new McpAgendaTools({ url: env.MCP_URL, token: env.MCP_TOKEN })
    : undefined;
  return new ModelAgent({
    providers,
    system: modelSystemPrompt({ agenda: agenda !== undefined }),
    ...(agenda ? { tools: agenda } : {}),
  });
}

/**
 * O Claude Code da assinatura (ADR 0037), ligado so onde o `claude` desta maquina tem login (desenvolvimento, ou
 * `BRAID_CLAUDE_CODE=on`) e o dono e conhecido: so os pedidos dele rodam. Com o MCP configurado, ele ve a agenda pelo
 * servidor `braid`.
 */
function claudeCodeAgent(env: ServerEnv): ClaudeCodeAgent | undefined {
  const owner = claudeCodeOwner(env);
  if (!claudeCodeEnabled(env) || !owner) return undefined;
  const agenda = modelAgendaOwner() !== undefined && env.MCP_URL && env.MCP_TOKEN
    ? { url: env.MCP_URL, token: env.MCP_TOKEN }
    : undefined;
  return new ClaudeCodeAgent({ owner, system: modelSystemPrompt({ agenda: agenda !== undefined }), ...(agenda ? { agenda } : {}) });
}

/** Os ganchos do pi que so os testes usam: o provedor roteirizado e um perfil com os tetos que o teste precisa. */
export interface PiHooks {
  configureRuntime?: PiAgentExecutorDeps["configureRuntime"];
  profile?: (name: AgentProfileName) => AgentProfile;
  /** A caixa de e-mail falsa dos testes, no lugar do Gmail (a de producao so le, com o token do dono). */
  mailbox?: Mailbox;
  /** A leitura falsa das conversas do WhatsApp, no lugar da que a ponte guardou (`InMemoryWhatsAppStore`). */
  whatsAppReader?: WhatsAppReader;
}

export interface RequestOperationsDeps {
  jobs: JobsService;
  store: RequestStore;
  database: SqliteDatabase;
  tasks: TaskRepository;
  artifacts: ArtifactRepository;
  recurrences: RecurrenceRepository;
  createTask: CreateTaskUseCase;
  batchWriter: EntityBatchWriter;
  sql: ScopedSqlQuery;
  projects: Pick<ProjectQuery, "list">;
  artifactBuilder: ArtifactBuilder;
  files: AgentFilesService;
  /** Onde o alimento pendente espera os nutrientes; o gateway que os calcula depende do runtime (`openrouter` ou o perfil `refeicoes`). */
  foods: FoodGenerationRepository;
  env: ServerEnv;
  /** Guardar um vídeo do YouTube pelo chat vira o pedido de transcrição (o mesmo da extensão). */
  transcribe?: Pick<RequestTranscriptionUseCase, "execute">;
  /** Pôr a conversa num projeto e mandá-la para revisão, na rota por passos, sem o Hermes (ADR 0026). */
  conversation?: ConversationActions;
  /**
   * A criação da tarefa agendada pedida no chat, pelo mesmo caso de uso do formulário (ADR 0036), e a leitura do que um
   * turno já criou.
   */
  scheduling?: { create: Pick<CreateScheduledTaskUseCase, "execute">; scheduled: Pick<ScheduledTasks, "createdFrom"> };
  pi?: PiHooks;
  /** Os casos de uso que as ferramentas do agente geral (pi, ADR 0038) chamam: a leitura ampla e as escritas proprias. */
  agenda?: AgendaUseCases;
  /** Guardar o resumo dos e-mails do dia (`save_email_summary`, perfil `email`, ADR 0038). */
  emailSummary: EmailSummarySaver;
  /** As conversas do WhatsApp que a ponte guardou (ADR 0038): as ferramentas do perfil `whatsapp` leem so por ela. */
  whatsAppReader?: WhatsAppReader;
}

/**
 * Monta o worker dos pedidos (ADR 0013) sobre a fila unica: um dispatcher, um
 * worker por tipo de passo e o registro dos handlers. Nao inicia o polling; quem
 * decide a hora e o composition root, depois de todos os handlers existirem.
 */
export function createRequestOperations(deps: RequestOperationsDeps): RequestOperations {
  const { store, env } = deps;
  const reasoning = env.OPENROUTER_PROCESS_REASONING === "off" ? undefined : env.OPENROUTER_PROCESS_REASONING;
  const structured = stepGateway(env);
  const runner = new RequestAgentRunner(structured, { thoughts: store, ...(reasoning ? { reasoning } : {}) });
  const repositories = { tasks: deps.tasks, artifacts: deps.artifacts, recurrences: deps.recurrences };
  // O lugar que a IA tira do pedido passa pela mesma busca de mapas do formulario.
  const places = new PlaceResolver(new PhotonPlaceSearchGateway());
  const commandParsing = new StructuredTaskCommandParsingGateway(structured);
  const workers = { store, runner, batchWriter: deps.batchWriter, repositories, createTask: deps.createTask, places };

  // Os agentes de perfil (pi, ADR 0038): so com `AGENT_RUNTIME=pi`. Com `hermes` nada muda.
  const pi = agentRuntimeOf(env) === "pi" ? piRuntime(deps, repositories, places) : undefined;
  const profiles = pi?.profiles;
  // A estimativa do alimento (geracao da refeicao e `food-edit`) passa pelo perfil `refeicoes` no pi (ADR 0038).
  const foodParsing = pi?.foodParsing ?? new StructuredFoodParsingGateway(structured);
  const food = new GenerateFoodUseCase(deps.foods, foodParsing);

  return new RequestOperations(deps.jobs, store, {
    dispatcher: new RequestDispatcher(store, new JevClient(), {
      candidates: new SqliteCandidateQuery(deps.database), model: configModelFor,
      ...(profiles ? { entityProfile: true, generalProfile: true, mealProfile: true } : {}),
      ...(deps.conversation ? { conversation: deps.conversation } : {}),
      ...(deps.scheduling ? { schedule: new ScheduleFromChat({ runner, store, projects: deps.projects, ...deps.scheduling }) } : {}),
    }),
    entity: new RequestEntityWorker({
      ...workers,
      sql: deps.sql,
      projects: deps.projects,
      ...(deps.transcribe ? { transcribe: transcribeWith(deps.transcribe) } : {}),
    }),
    edit: new RequestEditWorker(workers),
    query: new RequestQueryWorker({ store, runner, sql: deps.sql, projects: deps.projects }),
    finalizer: new RequestFinalizer({ store, runner }),
    editTarget: new RequestEditTargetWorker({
      store, repositories, files: deps.files, failureText: (code) => uiConfig.targetFailed[code],
    }),
    targetEdit: new RequestTargetEditWorker({
      ...workers, foodParsing, artifactBuilder: deps.artifactBuilder, files: deps.files,
    }),
    // O Hermes desligado nao tem cliente: o fallback que chega a ele termina com o aviso.
    hermes: new HermesTurnWorker(
      store,
      env.AI_AUTOMATION === "on"
        ? new HermesClient({
            url: env.HERMES_URL,
            apiKey: env.HERMES_API_KEY,
            ...(env.HERMES_MCP_URL && env.MCP_TOKEN ? { mcp: { url: env.HERMES_MCP_URL, token: env.MCP_TOKEN } } : {}),
          })
        : undefined,
      env.MCP_OWNER_USER_ID,
    ),
    // Sem nenhuma chave de provedor nao ha agente: a rota responde 404 e um pedido antigo termina com o aviso.
    model: new ModelTurnWorker(store, modelAgent(env), undefined, claudeCodeAgent(env)),
    voice: new VoiceTaskWorker({ store, parsing: commandParsing, createTask: deps.createTask, batchWriter: deps.batchWriter, places }),
    title: new ChatTitleWorker({ store, runner }),
    food,
    ...(profiles ? { profile: profiles } : {}),
  });
}

/**
 * O executor do pi com o catalogo de ferramentas do servidor e o passo que o roda. As ferramentas chamam os mesmos
 * casos de uso dos agentes de passo: a consulta enxuta e o aplicador de lote.
 */
function piRuntime(
  deps: RequestOperationsDeps, repositories: { tasks: TaskRepository; artifacts: ArtifactRepository; recurrences: RecurrenceRepository },
  places: PlaceResolver,
): { profiles: RequestProfileWorker; foodParsing: PiFoodParsingGateway } {
  const { store, env } = deps;
  const applier = new EntityChangeApplier({
    batchWriter: deps.batchWriter, repositories, createTask: deps.createTask, projects: deps.projects, places,
    ...(deps.transcribe ? { transcribe: transcribeWith(deps.transcribe) } : {}),
  });
  // A busca na internet: `web_search` e `fetch_page` ficam no catalogo para os perfis que as listam.
  const web = new TavilyWebSearch(env.TAVILY_API_KEY);
  // Sem a leitura (nenhum caso real, so um teste que monta a API a mao), o perfil `whatsapp` nao teria ferramenta nenhuma.
  const whatsAppReader: WhatsAppReader = deps.pi?.whatsAppReader ?? deps.whatsAppReader ?? NO_WHATSAPP;
  const catalog = new ToolCatalog([
    queryEntitiesTool(deps.sql), applyChangesTool(applier, store), webSearchTool(web), fetchPageTool(web), ...agentFileTools(deps.files),
    ...(deps.agenda ? agendaReadTools(agendaReaders(deps.agenda)) : []),
    ...(deps.agenda && deps.conversation
      ? agendaWriteTools({ writers: agendaWriters(deps.agenda), conversation: deps.conversation, store })
      : []),
    // O e-mail e so do dono (`ownerOnly`): o Gmail de producao so le; sem as credenciais a caixa diz que nao esta ligada.
    ...emailTools({
      mailbox: deps.pi?.mailbox ?? new GmailMailbox({
        clientId: env.GMAIL_CLIENT_ID, clientSecret: env.GMAIL_CLIENT_SECRET, refreshToken: env.GMAIL_REFRESH_TOKEN,
      }),
      saver: deps.emailSummary, store,
    }),
    // O WhatsApp e so do dono (`ownerOnly`): le o que a ponte guardou (ou a leitura falsa dos testes) e nunca envia nada.
    ...whatsAppReadTools(whatsAppReader),
  ]);
  // Um perfil com ferramenta fora do catalogo derruba a subida, e nao o pedido de alguem.
  for (const name of PROFILE_STEP_AGENTS) catalog.select(loadAgentProfile(name).tools);
  const executor = new PiAgentExecutor({
    sessions: new SqliteAgentSessionStore(deps.database), ledger: new SqliteAgentToolLedger(deps.database), catalog,
    keys: providerKeys(env), ownerUserId: env.AGENT_OWNER_USER_ID,
    ...(deps.pi?.configureRuntime ? { configureRuntime: deps.pi.configureRuntime } : {}),
  });
  const profile = deps.pi?.profile ?? ((name: AgentProfileName) => loadAgentProfile(name));
  return {
    profiles: new RequestProfileWorker({ store, executor, profile, projects: deps.projects, ownerUserId: env.AGENT_OWNER_USER_ID }),
    foodParsing: new PiFoodParsingGateway({ executor, profile: () => profile("refeicoes") }),
  };
}

/** A leitura do WhatsApp de quem monta a API sem a ponte: nenhuma conversa guardada. */
const NO_WHATSAPP: WhatsAppReader = { listChats: async () => [], readChat: async () => undefined };

/**
 * Registra o job interno `video-transcription-format` (spec #39, #46) no worker
 * da fila unica (ADR 0013). O composition root registra antes de o polling
 * comecar, como todos os outros handlers.
 */
export function registerFormatTranscriptionJob(
  jobs: Pick<JobsService, "register">,
  gate: Pick<DailyReadingGate, "place">,
  requests: TranscriptionRequests,
  env: ServerEnv,
): void {
  // A formatacao sempre pede o Haiku da Anthropic (`FORMAT_MODEL`): sem chave dela neste ambiente a chamada falha como
  // indisponivel e o pedido termina `failed`, em vez de ficar parado.
  const format = new FormatTranscriptionUseCase(gate, requests, new PiStructuredCompletionGateway({ keys: providerKeys(env) }));
  jobs.register(
    TRANSCRIPTION_FORMAT_JOB,
    async (raw, context) => {
      await format.run((raw as { requestId: string }).requestId, context.userId);
    },
    {
      // O job esgotou as tentativas: o pedido nao fica em `running` para sempre.
      onFailure: async (raw, context) => {
        await format.fail((raw as { requestId: string }).requestId, context.userId);
      },
    },
  );
}

/** O pedido de transcrição como o agente do chat o usa: o vídeo, a pessoa e o id do documento que ele grava. */
function transcribeWith(useCase: Pick<RequestTranscriptionUseCase, "execute">) {
  return async (url: string, userId: string): Promise<string> => (await useCase.execute({ url }, { userId })).artifactId;
}
