import { computerScreenStateSchema } from "@repo/contracts/computer-screen";
import {
  agendaPageSchema,
  saveVaultKeyInputSchema, repositoryConfirmationInputSchema, chosenRepositoriesSchema, chosenRepositorySchema,
  externalWriteRequestListSchema,
  externalWriteRequestSchema,
  externalWritePermissionSchema, externalWritePermissionsSchema,
  savedVaultEntrySchema,
  vaultSchema,
  providersSchema,
  createCustomProviderInputSchema, customProviderSchema, updateCustomProviderInputSchema,
  defaultModelSchema,
  freeUsageSchema,
  routerModelSchema,
  routerModelSelectionSchema, createPersonAgentInputSchema, machineFolderAnswerSchema, machineFoldersInputSchema, machineFoldersSchema, openMachineFolderInputSchema, openedMachineFolderSchema, machineModelRequestSchema, machineOrderAcceptanceSchema, machineOrderSchema, machineReportResultSchema, machineReportSchema, machineRequestResultSchema, machinesSchema, ollamaSearchSchema, ollamaTagsSchema, machineTurnAcceptedSchema, machineTurnInputSchema, personAgentSchema, personAgentsSchema, updatePersonAgentInputSchema,
  availableSkillsSchema, installedSkillSchema, installSkillInputSchema, readableFilesSchema, skillInstallationSchema, skillTextInputSchema,
  modelSelectionSchema,
  agentRunDetailSchema,
  agentRunSchema,
  agentRunUpdateSchema,
  agentRunUpdatesPageSchema,
  setThreadSituationInputSchema,
  threadDetailSchema,
  threadPageSchema,
  threadSchema,
  cancelAgentRunResultSchema,
  createAgentRunInputSchema,
  artifactSchema,
  createArtifactRequestSchema,
  createArtifactResponseSchema,
  createProjectInputSchema, projectInfoSchema, projectDetailSchema, projectSummarySchema, updateProjectInputSchema,
  createTaskInputSchema,
  createScheduledTaskInputSchema,
  updateScheduledTaskInputSchema,
  scheduledTaskSchema,
  createRecurrenceInputSchema,
  dailyReadingInputSchema,
  deployLogAppendResultSchema,
  deployLogChunkInputSchema,
  deployRunReportResultSchema,
  deployRunSnapshotSchema,
  localChatReportResultSchema,
  localChatReportSchema,
  deployStepLogReadSchema,
  dailyReadingResultSchema,
  sleepNightInputSchema,
  sleepNightResultSchema,
  workoutSessionInputSchema,
  workoutSessionResultSchema,
  whatsappSummaryInputSchema,
  projectSchema,
  projectMarkCatalogSchema,
  setTaskSituationInputSchema,
  transcriptionDeliveryInputSchema,
  transcriptionDeliveryResultSchema,
  transcriptionLeaseInputSchema,
  transcriptionLeaseResultSchema,
  transcriptionRequestInputSchema,
  transcriptionRequestResultSchema,
  transcriptionReservationSchema,
  taskCardSchema,
  taskSchema,
  recurrenceSchema,
  requestSchema,
  modelOptionsSchema,
  claudeCommandsSchema,
  personChatCommandsSchema,
  placeSuggestionSchema,
  composioConnectionsSchema,
  composioToolkitDetailSchema,
  composioToolkitGuideStateSchema,
  composioToolkitSchema,
  startComposioConnectionInputSchema,
  startComposioConnectionResultSchema,
  tagSuggestionSchema,
  setArtifactBookmarkInputSchema,
  updateArtifactRequestSchema,
  updateTaskInputSchema,
  updateRecurrenceInputSchema,
} from "@repo/contracts/schemas";
import { z } from "zod";
import { TASK_KINDS, ARTIFACT_TYPES, TASK_STATUSES, PRIORITIES } from "@repo/domain";
import { editRequestBody } from "../features/request-agent-file-edit/request-agent-file-edit.route";
import {
  conversationProjectResultSchema, setConversationProjectBody,
} from "../features/set-conversation-project/set-conversation-project.route";
import {
  conversationSkipReviewResultSchema, setConversationSkipReviewBody,
} from "../features/set-conversation-skip-review/set-conversation-skip-review.route";
import { applyAgentChangesBody, applyAgentChangesResult } from "../features/apply-agent-changes/apply-agent-changes.route";
import { restoreBody } from "../features/restore-agent-file/restore-agent-file.route";
import {
  startEditRequestBody,
  startModelRequestBody,
  startRequestBody,
  startVoiceRequestBody,
} from "../api-core/requests/request-input.schemas";

/**
 * O que o Swagger nao consegue ler dos controllers: eles recebem o corpo como
 * tipo TypeScript e validam com zod, entao nada disso chega ao documento
 * gerado. Este catalogo diz, rota por rota, o grupo, o resumo, os filtros, o
 * corpo e a resposta. Os formatos saem dos mesmos esquemas zod dos contratos.
 */

const agentFileSchema = z.object({
  path: z.string(), kind: z.enum(["skill", "agent"]), hash: z.string(), missing: z.boolean(),
  tags: z.array(z.string()), description: z.string(),
});

/** Os formatos nomeados do documento (`components.schemas`). */
export const documentedSchemas = {
  SaveVaultKeyInput: saveVaultKeyInputSchema,
  ExternalWriteRequest: externalWriteRequestSchema,
  ExternalWriteRequestList: externalWriteRequestListSchema,
  ExternalWritePermission: externalWritePermissionSchema,
  ExternalWritePermissions: externalWritePermissionsSchema,
  VaultEntry: savedVaultEntrySchema,
  Vault: vaultSchema,
  RepositoryConfirmationInput: repositoryConfirmationInputSchema,
  ChosenRepository: chosenRepositorySchema,
  ChosenRepositories: chosenRepositoriesSchema,
  Providers: providersSchema,
  CustomProvider: customProviderSchema,
  CreateCustomProviderInput: createCustomProviderInputSchema,
  UpdateCustomProviderInput: updateCustomProviderInputSchema,
  FreeUsage: freeUsageSchema,
  DefaultModel: defaultModelSchema,
  SetDefaultModelInput: modelSelectionSchema,
  RouterModel: routerModelSchema,
  SetRouterModelInput: routerModelSelectionSchema,
  Machines: machinesSchema,
  OllamaSearch: ollamaSearchSchema,
  OllamaTags: ollamaTagsSchema,
  MachineReport: machineReportSchema,
  MachineReportResult: machineReportResultSchema,
  MachineModelRequest: machineModelRequestSchema,
  MachineRequestResult: machineRequestResultSchema,
  MachineTurnInput: machineTurnInputSchema,
  MachineTurnAccepted: machineTurnAcceptedSchema,
  MachineOrder: machineOrderSchema,
  MachineOrderAcceptance: machineOrderAcceptanceSchema,
  MachineFoldersInput: machineFoldersInputSchema,
  MachineFolders: machineFoldersSchema,
  OpenMachineFolderInput: openMachineFolderInputSchema,
  OpenedMachineFolder: openedMachineFolderSchema,
  MachineFolderAnswer: machineFolderAnswerSchema,
  PersonAgents: personAgentsSchema,
  PersonAgent: personAgentSchema,
  CreatePersonAgentInput: createPersonAgentInputSchema,
  UpdatePersonAgentInput: updatePersonAgentInputSchema,
  AvailableSkills: availableSkillsSchema,
  InstallSkillInput: installSkillInputSchema,
  SkillInstallation: skillInstallationSchema,
  SkillTextInput: skillTextInputSchema,
  InstalledSkill: installedSkillSchema,
  ReadableFiles: readableFilesSchema,
  TaskCard: taskCardSchema,
  AgendaPage: agendaPageSchema,
  Task: taskSchema,
  CreateTaskInput: createTaskInputSchema,
  UpdateTaskInput: updateTaskInputSchema.omit({ taskId: true }),
  SetTaskSituationInput: setTaskSituationInputSchema,
  CreatedTask: z.object({ taskId: z.string() }),
  ApplyAgentChangesInput: applyAgentChangesBody,
  ApplyAgentChangesResult: applyAgentChangesResult,
  StartedScheduledRun: z.object({ runId: z.string() }),
  CreateScheduledTaskInput: createScheduledTaskInputSchema,
  UpdateScheduledTaskInput: updateScheduledTaskInputSchema,
  ScheduledTask: scheduledTaskSchema,
  DailyReadingInput: dailyReadingInputSchema,
  DailyReadingResult: dailyReadingResultSchema,
  WhatsAppSummaryInput: whatsappSummaryInputSchema,
  SleepNightInput: sleepNightInputSchema,
  SleepNightResult: sleepNightResultSchema,
  WorkoutSessionInput: workoutSessionInputSchema,
  WorkoutSessionResult: workoutSessionResultSchema,
  TranscriptionRequestInput: transcriptionRequestInputSchema,
  TranscriptionRequestResult: transcriptionRequestResultSchema,
  TranscriptionReservation: transcriptionReservationSchema,
  TranscriptionLeaseInput: transcriptionLeaseInputSchema,
  TranscriptionLeaseResult: transcriptionLeaseResultSchema,
  TranscriptionDeliveryInput: transcriptionDeliveryInputSchema,
  TranscriptionDeliveryResult: transcriptionDeliveryResultSchema,
  LocalChatReport: localChatReportSchema,
  LocalChatReportResult: localChatReportResultSchema,
  DeployRunSnapshot: deployRunSnapshotSchema,
  DeployRunReportResult: deployRunReportResultSchema,
  DeployLogChunkInput: deployLogChunkInputSchema,
  DeployLogAppendResult: deployLogAppendResultSchema,
  DeployStepLogRead: deployStepLogReadSchema,
  TagSuggestion: tagSuggestionSchema,
  PlaceSuggestion: placeSuggestionSchema,
  ComputerScreenState: computerScreenStateSchema,
  ComposioConnections: composioConnectionsSchema,
  ComposioToolkit: composioToolkitSchema,
  ComposioToolkitDetail: composioToolkitDetailSchema,
  ComposioToolkitGuideState: composioToolkitGuideStateSchema,
  StartComposioConnectionInput: startComposioConnectionInputSchema,
  StartComposioConnectionResult: startComposioConnectionResultSchema,
  Artifact: artifactSchema,
  CreateArtifactRequest: createArtifactRequestSchema,
  CreatedArtifact: createArtifactResponseSchema,
  UpdateArtifactRequest: updateArtifactRequestSchema,
  SetArtifactBookmarkInput: setArtifactBookmarkInputSchema,
  Project: projectSchema,
  ProjectInfo: projectInfoSchema,
  ProjectSummary: projectSummarySchema,
  ProjectDetail: projectDetailSchema,
  UpdateProjectInput: updateProjectInputSchema,
  CreateProjectInput: createProjectInputSchema,
  ProjectMarkCatalog: projectMarkCatalogSchema,
  Recurrence: recurrenceSchema,
  CreateRecurrenceInput: createRecurrenceInputSchema,
  UpdateRecurrenceInput: updateRecurrenceInputSchema.omit({ recurrenceId: true }),
  CreatedRecurrence: z.object({ recurrenceId: z.string() }),
  Request: requestSchema,
  StartRequestInput: startRequestBody,
  StartEditRequestInput: startEditRequestBody,
  StartModelRequestInput: startModelRequestBody,
  ModelOptions: modelOptionsSchema,
  ClaudeCommands: claudeCommandsSchema,
  PersonChatCommands: personChatCommandsSchema,
  StartVoiceRequestInput: startVoiceRequestBody,
  SetConversationProjectInput: setConversationProjectBody,
  ConversationProjectResult: conversationProjectResultSchema,
  SetConversationSkipReviewInput: setConversationSkipReviewBody,
  ConversationSkipReviewResult: conversationSkipReviewResultSchema,
  StartedRequest: z.object({ requestId: z.string() }),
  AgentFileList: z.object({ files: z.array(agentFileSchema) }),
  AgentFileText: z.object({ path: z.string(), text: z.string() }),
  AgentFileBackupList: z.object({
    backups: z.array(z.object({ id: z.string(), path: z.string(), createdAt: z.iso.datetime(), sizeBytes: z.number().int() })),
  }),
  AgentFileEditRequest: editRequestBody,
  RestoreAgentFileRequest: restoreBody,
  AgentRun: agentRunSchema,
  AgentRunDetail: agentRunDetailSchema,
  CreateAgentRunInput: createAgentRunInputSchema,
  AgentRunUpdatesPage: agentRunUpdatesPageSchema,
  AgentRunUpdate: agentRunUpdateSchema,
  CancelAgentRunResult: cancelAgentRunResultSchema,
  Thread: threadSchema,
  ThreadDetail: threadDetailSchema,
  ThreadPage: threadPageSchema,
  SetThreadSituationInput: setThreadSituationInputSchema,
  Error: z.object({ error: z.string() }),
} as const;

export type SchemaName = keyof typeof documentedSchemas;

export const documentedTags = [
  { name: "Tarefas", description: "A agenda, a lista de tarefas e cada tarefa de pessoa." },
  { name: "Tags", description: "Sugestão de tags já usadas." },
  { name: "Locais", description: "Busca de locais para o campo de local da tarefa." },
  { name: "Computador", description: "A tela do computador da própria pessoa (ADR 0065)." },
  { name: "Conexões", description: "Contas de serviços externos ligadas no Composio para os agentes usarem." },
  { name: "Vault", description: "As chaves de IA e de serviços que cada pessoa guarda, cifradas (ADR 0066). Só sessão." },
  { name: "Repositórios do agente", description: "Os repositórios do GitHub em que o agente trabalha sozinho com a chave da pessoa (ADR 0095). Só sessão." },
  { name: "Pedidos de aprovação", description: "A escrita num serviço externo com a chave da pessoa que espera o sim dela (ADR 0095). Só sessão." },
  { name: "Computadores da pessoa", description: "Os computadores em que o app da pessoa roda e os programas de agente de cada um (spec #501). Só sessão." },
  { name: "Agentes da pessoa", description: "Os agentes que cada pessoa tem, entre os quais o Roteador escolhe (spec #509). Só sessão." },
  { name: "Artefatos", description: "O conteúdo que as tarefas criam e usam: texto, alimento, sono e treino." },
  { name: "Projetos", description: "Onde cada tarefa fica guardada. Toda tarefa tem um projeto; sem escolha, é o `diario`." },
  { name: "Séries", description: "Regras de repetição e o que cada ocorrência copia." },
  { name: "Pedidos ao agente", description: "Abrir, acompanhar e cancelar pedidos em texto ou fala." },
  {
    name: "Serviço local de transcrição",
    description: "As três operações do serviço que transcreve vídeos no computador do dono (spec #39). Só a chave de dispositivo com a permissão de transcrição as acessa; sessão comum recebe 403.",
  },
  {
    name: "Relato de deploy",
    description: "O relato que o pipeline local de deploy faz ao Braid (ADR 0031). Só a chave de dispositivo com a permissão de deploy acessa; sessão comum e a chave de transcrição recebem 403.",
  },
  { name: "Configuração do agente", description: "Skills e agentes como arquivos (ADR 0005). Só quem administra acessa." },
  { name: "Execuções de agente", description: "Abrir, acompanhar em tempo real (SSE com replay por cursor), detalhar e cancelar execuções do runtime de agentes (`agent_runs`)." },
] as const;

type TagName = (typeof documentedTags)[number]["name"];

export interface QueryDoc {
  description: string;
  type?: "string" | "integer" | "number" | "boolean";
  format?: "date-time";
  enum?: readonly string[];
  minimum?: number;
  maximum?: number;
  default?: number;
  required?: boolean;
}

export interface OperationDoc {
  tag: TagName;
  summary: string;
  description?: string;
  query?: Record<string, QueryDoc>;
  body?: SchemaName;
  success: {
    status: 200 | 201 | 202 | 204;
    description: string;
    schema?: SchemaName;
    list?: boolean;
    /** Ausente, `application/json`. Num stream, `schema` descreve o `data` de cada frame. */
    contentType?: "text/event-stream";
  };
  /** Alem de 401 e 403, que toda rota pode responder. */
  errors?: Partial<Record<400 | 404 | 409 | 410 | 422 | 429 | 502 | 503, string>>;
  /** Aceita o header `Idempotency-Key`. */
  idempotent?: boolean;
  /** Leitura condicional: aceita `If-None-Match` e responde 304. */
  conditional?: boolean;
}

const instant = (description: string): QueryDoc => ({ description, type: "string", format: "date-time" });
const limit = (max: number, fallback?: number): QueryDoc => ({
  description: "Quantos itens no máximo.",
  type: "integer", minimum: 1, maximum: max, ...(fallback === undefined ? {} : { default: fallback }),
});
const tag: QueryDoc = { description: "Só os que têm esta tag." };
const projectFilter: QueryDoc = { description: "Só os deste projeto: o `id` de `GET /api/projects`." };
const search: QueryDoc = { description: "Texto a procurar no nome e na descrição." };

const invalid = "Entrada inválida; `error` diz o campo.";
const stale = "`expectedRevision` não é mais a revisão atual: alguém editou antes.";
const idempotencyClash = "Outra requisição com a mesma `Idempotency-Key` ainda está em andamento.";
const idempotencyReuse = "A `Idempotency-Key` já foi usada com um corpo diferente.";
const modelOff = "O modo modelo está desligado para esta pessoa: nenhum provedor ligado com uma chave dela no Vault.";
const agentRuntimeOff = "A API não abriu o `agents.db` (`AGENTS_DATABASE_PATH`); o runtime dos agentes não está disponível.";
const ownerOnly = "Só quem tem o papel `admin` acessa; os demais recebem 403.";

/** Uma entrada por rota, na forma `METODO /caminho` do documento OpenAPI. */
export const documentedOperations: Record<string, OperationDoc> = {
  "GET /api/tasks": {
    tag: "Tarefas",
    summary: "Lista a agenda, em páginas",
    description: "As tarefas de uma janela de tempo. Passe o `nextCursor` da resposta em `cursor` para a página seguinte.",
    query: {
      from: instant("Início da janela."),
      to: instant("Fim da janela."),
      kind: { description: "Só tarefas deste tipo.", enum: [...TASK_KINDS] },
      tag,
      projectId: projectFilter,
      cursor: { description: "O `nextCursor` da página anterior." },
      limit: limit(100, 50),
    },
    success: { status: 200, description: "Uma página da agenda.", schema: "AgendaPage" },
    errors: { 400: invalid },
  },
  "GET /api/tasks/tracked": {
    tag: "Tarefas",
    summary: "Lista as tarefas",
    description: "As tarefas acompanhadas por status, com ou sem data. `status` e `priority` aceitam vários valores separados por vírgula.",
    query: {
      status: { description: `Um ou mais status, separados por vírgula: ${TASK_STATUSES.join(", ")}.` },
      priority: { description: `Uma ou mais prioridades, separadas por vírgula: ${PRIORITIES.join(", ")}.` },
      tag,
      projectId: projectFilter,
      q: search,
      from: instant("Só tarefas a partir deste instante."),
      to: instant("Só tarefas até este instante."),
      longRunning: { description: "`true` para só as tarefas longas, `false` para só os demais.", type: "boolean" },
      limit: limit(100),
    },
    success: { status: 200, description: "As tarefas que passam nos filtros.", schema: "TaskCard", list: true },
    errors: { 400: invalid },
  },
  "POST /api/tasks": {
    tag: "Tarefas",
    summary: "Cria uma tarefa",
    description: "Cria uma tarefa de pessoa, com os artefatos novos ou já existentes que ela carrega. `projectId` põe a tarefa num projeto do usuário; sem ele, ela fica em `diario`. A execução do agente que cria (a que o crachá do auth diz, a partir do token da execução) vira `createdByRunId`.",
    body: "CreateTaskInput",
    success: { status: 201, description: "A tarefa foi criada.", schema: "CreatedTask" },
    errors: { 400: invalid, 404: "Projeto não encontrado (não existe ou não é do usuário).", 409: idempotencyClash, 422: idempotencyReuse },
    idempotent: true,
  },
  "POST /api/agent/changes": {
    tag: "Tarefas",
    summary: "Grava um lote de tarefas e artefatos, tudo ou nada",
    description:
      "O `apply_changes` do agente (ADR 0053): cria e edita várias tarefas, notas e séries numa transação só. A refeição já nasce com o alimento ligado, a nota nasce ligada à tarefa e `project` (o nome) cria o projeto que não existe. Os valores das edições são absolutos e não há como apagar. Com `Idempotency-Key`, repetir o lote que já foi gravado devolve o mesmo resultado, sem gravar nada (`replayed: true` no resultado do dominio, o cabeçalho `Idempotent-Replayed` na resposta). A execução do agente que escreve é a que o crachá do auth diz, a partir do token da execução.",
    body: "ApplyAgentChangesInput",
    success: { status: 200, description: "O lote está gravado; a resposta diz os ids e a frase pronta.", schema: "ApplyAgentChangesResult" },
    errors: { 400: invalid, 404: "Tarefa, artefato, série ou projeto não encontrado (não existe ou não é do usuário).", 409: idempotencyClash, 422: idempotencyReuse },
    idempotent: true,
  },
  "POST /api/tasks/daily-reading": {
    tag: "Tarefas",
    summary: "Guarda uma página lida na Leitura diária do dia",
    description:
      "Recebe uma página já em markdown e a guarda como artefato de texto na tarefa \"Leitura diária\" de hoje, criando a tarefa a fazer, às 18h do dia, quando ela ainda não existe. A mesma página guardada de novo no mesmo dia atualiza o artefato dela. Guardar uma página numa leitura que já existe a devolve para a fazer. Imagens e vídeos entram no markdown como endereços.",
    body: "DailyReadingInput",
    success: { status: 200, description: "A página está na leitura do dia.", schema: "DailyReadingResult" },
    errors: { 400: invalid },
  },
  "POST /api/tasks/daily-reading/whatsapp-summary": {
    tag: "Tarefas",
    summary: "Guarda o resumo do WhatsApp na Leitura diária do dia",
    description:
      "Recebe o resumo das conversas do WhatsApp, já em markdown no formato das fichas, e o guarda como artefato `whatsapp_summary` na tarefa \"Leitura diária\" de hoje, criando a tarefa a fazer, às 18h do dia, quando ela ainda não existe. Salvar de novo no mesmo dia atualiza o mesmo resumo. Com `Idempotency-Key`, repetir a chamada que já deu certo devolve o mesmo resultado. Quem chama é o agente, pelo MCP, por iniciativa dele.",
    body: "WhatsAppSummaryInput",
    success: { status: 200, description: "O resumo está na leitura do dia.", schema: "DailyReadingResult" },
    errors: { 400: invalid, 409: idempotencyClash, 422: idempotencyReuse },
    idempotent: true,
  },
  "POST /api/tasks/sleep-night": {
    tag: "Tarefas",
    summary: "Guarda a noite de sono lida do relógio",
    description:
      "Recebe a noite que o agente leu do relógio: `date` (o dia em que a pessoa acordou, `AAAA-MM-DD`), `trackedSleepTime` (minutos), `score` (0 a 100) e, se vieram, os horários `bedtime` e `wakeTime` (`HH:MM` locais), os minutos de cada estágio, a frequência cardíaca de repouso e os despertares. Na primeira vez cria o artefato de Sono \"Noite de DD/MM\" e a tarefa de referência \"Dormir\" (de pessoa, tipo sono, sem status), que o cria, no projeto padrão; a tarefa vai de `bedtime` a `wakeTime` em `America/Sao_Paulo`, começando no dia anterior quando a pessoa deitou antes da meia-noite. Sem os dois horários, a tarefa termina em `wakeTime` (ou às 07:00 de `date`) e começa a duração do sono antes. Salvar de novo a mesma data substitui os dados da noite no mesmo artefato e reposiciona a mesma tarefa, sem criar outros, e mantém o nome que a pessoa deu ao artefato. Valores inválidos são recusados com 400. Quem chama é o agente, pelo MCP, por iniciativa dele.",
    body: "SleepNightInput",
    success: { status: 200, description: "A noite está guardada; a resposta diz os ids e o que nasceu agora.", schema: "SleepNightResult" },
    errors: { 400: invalid, 409: idempotencyClash, 422: idempotencyReuse },
    idempotent: true,
  },
  "POST /api/tasks/workout": {
    tag: "Tarefas",
    summary: "Guarda o treino lido do relógio",
    description:
      "Recebe uma sessão que o agente leu do relógio: `type` (`walking_running`, `treadmill` ou `free_training`), `startedAt` (ISO 8601 com fuso), `durationSeconds` e só o que o relógio informou. Na primeira vez cria o artefato do treino e a tarefa de referência (de pessoa, tipo treino, sem status), que o cria, no projeto Saúde (criado quando falta). Salvar de novo com o mesmo `startedAt`, mesmo corrigindo o `type`, substitui os dados no mesmo artefato e reposiciona a mesma tarefa, e mantém o nome que a pessoa deu ao artefato ou à tarefa. Campos que não são do tipo e valores inválidos são recusados com 400. Quem chama é o agente, pelo MCP.",
    body: "WorkoutSessionInput",
    success: { status: 200, description: "O treino está guardado; a resposta diz os ids e o que nasceu agora.", schema: "WorkoutSessionResult" },
    errors: { 400: invalid, 409: idempotencyClash, 422: idempotencyReuse },
    idempotent: true,
  },
  "POST /api/tasks/transcription-requests": {
    tag: "Tarefas",
    summary: "Pede a transcrição de um vídeo do YouTube",
    description:
      "Recebe o endereço de um vídeo do YouTube (`watch?v=`, `youtu.be/`, `shorts/`, `embed/` ou `live/`) e, abre a execução `transcription` no agents.db (o pedido; a API de pedidos a mostra como `save_content_with_transcription`), grava o documento \"Transcrição na fila\" na Leitura diária do dia e libera a execução para o serviço local de transcrição reservar. Nenhuma linha de execução de agente nasce em app.db. Sem o agents.db configurado, responde 503. A Leitura diária nasce a fazer, às 18h do dia, ou volta para a fazer. O mesmo vídeo no mesmo dia, com o pedido ainda esperando ou rodando, devolve o pedido que existe (`created: false`); com o pedido já concluído, falho ou cancelado, nasce outro que atualiza o mesmo documento. Canal, playlist e busca são recusados.",
    body: "TranscriptionRequestInput",
    success: { status: 200, description: "O pedido está na fila de transcrição.", schema: "TranscriptionRequestResult" },
    errors: { 400: invalid },
  },
  "POST /api/transcription-worker/next": {
    tag: "Serviço local de transcrição",
    summary: "Reserva o próximo pedido de transcrição",
    description:
      "Devolve o pedido mais antigo do dono que espera o serviço local, com o endereço canônico do vídeo e o lease (`leaseToken`, `leaseExpiresAt`). Antes, o pedido cujo lease venceu volta para a fila. Com a fila vazia, responde 204 sem corpo. O serviço renova o lease em `lease` enquanto trabalha.",
    success: { status: 200, description: "O pedido reservado (ou 204, sem corpo, quando não há pedido na fila).", schema: "TranscriptionReservation" },
  },
  "POST /api/transcription-worker/lease": {
    tag: "Serviço local de transcrição",
    summary: "Renova o lease do pedido com o progresso",
    description: "Estende o lease e guarda a etapa e a porcentagem. Um lease vencido, trocado ou cancelado responde 409: o serviço deve largar o pedido.",
    body: "TranscriptionLeaseInput",
    success: { status: 200, description: "O novo vencimento do lease.", schema: "TranscriptionLeaseResult" },
    errors: { 400: invalid, 409: "O lease não vale mais: venceu, foi trocado ou o pedido foi cancelado." },
  },
  "POST /api/transcription-worker/deliver": {
    tag: "Serviço local de transcrição",
    summary: "Entrega o resultado ou a falha do pedido",
    description:
      "Com `outcome: completed`, grava o resultado cru numa entrada do pedido, leva o pedido a `running` e enfileira a formatação com o Haiku; acima do teto de tamanho, o pedido fica `failed` com `too_large` e a resposta já diz isso. Com `outcome: failed`, o pedido vai para `failed` com o código fechado, o documento diz o motivo e a Leitura diária do dia do pedido volta para a fazer. O corpo aceita até 4 MiB.",
    body: "TranscriptionDeliveryInput",
    success: { status: 200, description: "Como o pedido ficou: `running`, ou `failed` com o código.", schema: "TranscriptionDeliveryResult" },
    errors: { 400: invalid, 409: "O lease não vale mais: venceu, foi trocado ou o pedido foi cancelado." },
  },
  "PUT /api/deploy-report/runs/{runId}": {
    tag: "Relato de deploy",
    summary: "Relata o estado da execução de deploy",
    description:
      "Recebe o instantâneo inteiro da execução do pipeline local (sessões e etapas com estado e tempos, status, conclusão, commit, mensagem, disparo, início e fim). A identidade da execução é a do pipeline (`runId`) e vale por dono. A primeira chamada cria a execução de agente `deploy` do `agents.db` (`external_key` = `runId`; título \"Deploy braid DD/MM/YYYY HH:MM:SS\", início no fuso `America/Sao_Paulo`, fixo depois, em `meta.title`), que não é tarefa: não aparece na agenda nem nas tarefas acompanhadas e não escreve no `app.db`; as seguintes substituem o estado, então reenviar o mesmo instantâneo é seguro, até a execução terminar (`completed` ou `failed`): o instantâneo final aceito não é mais substituído (o atrasado, mesmo com o mesmo status, responde 200 sem mudar nada). O status da execução segue o do pipeline (`running` fica `running`, `completed` vira `succeeded`, `failed` e `interrupted` viram `failed`; a fase guarda o status do pipeline, `interrupted` entre eles) e uma execução que terminou não volta a rodar. Uma execução `running` sem nenhum relato (instantâneo, batimento ou pedaço de log) por 10 minutos é dada como `interrupted` pela API (as etapas que rodavam viram `stopped`): ela é final, e o relato tardio dela responde 410. Duas execuções do mesmo commit, com identidades diferentes, são duas execuções. O corpo aceita até 64 KiB.",
    body: "DeployRunSnapshot",
    success: { status: 200, description: "O id da execução de deploy (no campo `taskId`, que o pipeline registra), e se esta chamada a criou.", schema: "DeployRunReportResult" },
    errors: {
      400: invalid,
      409: "O instantâneo final (`completed` ou `failed`) declara mais log (`logBytes`) do que a API recebeu: o relator deve mandar o log que falta (pedaços em `.../steps/{stepId}/log`) e repetir o instantâneo.",
      410: "A execução foi interrompida (sem relato por 10 minutos) e é final: não reabre. O relator deve parar de relatar esta execução; o pipeline que voltar abre uma nova.",
      503: agentRuntimeOff,
    },
  },
  "PUT /api/deploy-report/runs/{runId}/steps/{stepId}/log": {
    tag: "Relato de deploy",
    summary: "Anexa um pedaço do log da etapa",
    description:
      "O relator manda o log da etapa em pedaços, por deslocamento em BYTES DO ARQUIVO de log do pipeline (`offset` e `bytes`; o mesmo espaço do `logBytes` do instantâneo). O `text` é o que saiu do computador, já com os segredos trocados por `***`, e por isso o tamanho dele não é `bytes`. A API só anexa quando `offset` é o tamanho que ela já tem da etapa; um pedaço que já está lá (`offset` menor) é ignorado e responde o tamanho atual; um buraco (`offset` maior) responde 409 com o tamanho atual, para o relator reenviar dali. O texto vai até 64 KiB por pedaço e o corpo até 512 KiB. Guarda até 1 MiB de texto por etapa e 8 MiB por execução: passando, guarda o começo e o fim e marca o corte, e o tamanho segue contando o arquivo inteiro. A execução e a etapa precisam existir (o instantâneo vem antes): senão é 404. Com o log declarado pelo instantâneo final ainda incompleto, o instantâneo responde 409. Numa execução já interrompida nada é anexado: 410; também 410 quando a retenção já apagou o texto da execução (30 dias depois do fim), para que texto novo não fique guardado nem legível.",
    body: "DeployLogChunkInput",
    success: { status: 200, description: "O tamanho que a API tem da etapa, em bytes do arquivo.", schema: "DeployLogAppendResult" },
    errors: { 400: invalid, 404: "A execução (deste dono) ou a etapa não existem.", 409: "Buraco: `offset` passou do tamanho guardado; o corpo traz `size`, o tamanho atual.", 410: "A execução foi interrompida (sem relato por 10 minutos) e é final, ou a retenção já removeu o texto do log dela: não reabre e não recebe mais texto. O relator deve parar de relatar esta execução; o pipeline que voltar abre uma nova.", 503: agentRuntimeOff },
  },
  "GET /api/agent-runs/{runId}/deploy/steps/{stepId}/log": {
    tag: "Execuções de agente",
    summary: "Lê o log de uma etapa do deploy",
    description:
      "Os pedaços do log que começam em `offset` (bytes do arquivo; zero sem `offset`) ou depois, cada um com a hora em que chegou. `nextOffset` é de onde a próxima leitura continua; `cut` diz que o teto de tamanho já cortou parte do log (os pedaços deixam de ser contíguos: o `offset` salta); `running` diz que a etapa ainda roda; `removed` diz que a retenção apagou o texto (30 dias depois do fim da execução; a execução, as etapas e os tempos ficam). Só o dono lê: a execução de outro usuário responde como a que não existe. Execução que não existe ou não é de deploy, e etapa que o instantâneo não tem, respondem 404. Não vale para o visitante com o link da agenda.",
    query: { offset: { description: "De onde ler, em bytes do arquivo de log.", type: "integer", minimum: 0, default: 0 } },
    success: { status: 200, description: "O log novo da etapa.", schema: "DeployStepLogRead" },
    errors: { 400: invalid, 404: "Execução não encontrada, que não é de deploy, ou sem essa etapa.", 503: agentRuntimeOff },
  },
  "GET /api/agent-runs/{runId}/deploy": {
    tag: "Execuções de agente",
    summary: "Lê o detalhe de deploy de uma execução",
    description:
      "O último instantâneo que o pipeline relatou da execução (sessões e etapas com estado e tempos, status, conclusão), sem texto de log. Só o dono lê: a execução de outro usuário responde como a que não existe. Uma execução que não existe ou que não é de deploy responde 404. Não vale para o visitante com o link da agenda.",
    success: { status: 200, description: "O instantâneo da execução de deploy.", schema: "DeployRunSnapshot" },
    errors: { 404: "Execução não encontrada ou que não é de deploy.", 503: agentRuntimeOff },
  },
  "GET /api/tasks/{taskId}": {
    tag: "Tarefas",
    summary: "Lê uma tarefa",
    success: { status: 200, description: "A tarefa, com os artefatos e as relações.", schema: "Task" },
    errors: { 404: "Tarefa não encontrada." },
  },
  "PATCH /api/tasks/{taskId}": {
    tag: "Tarefas",
    summary: "Edita uma tarefa",
    description: "Envie só os campos que mudam, mais o `expectedRevision` lida da tarefa. `null` em `status` ou numa data apaga o valor; `null` em `projectId` devolve a tarefa a `diario`. Com `Idempotency-Key`, repetir a chamada que já deu certo responde 204 de novo, sem editar outra vez (a retomada de uma execução do agente repete a chamada com a revisão que leu).",
    body: "UpdateTaskInput",
    success: { status: 204, description: "A tarefa foi editada." },
    errors: { 400: invalid, 404: "Tarefa ou projeto não encontrado.", 409: stale, 422: idempotencyReuse },
    idempotent: true,
  },
  "DELETE /api/tasks/{taskId}": {
    tag: "Tarefas",
    summary: "Apaga uma tarefa",
    success: { status: 204, description: "A tarefa foi apagada." },
    errors: { 404: "Tarefa não encontrada." },
  },

  "GET /api/tags": {
    tag: "Tags",
    summary: "Sugere tags por prefixo",
    query: {
      query: { description: "O começo do nome da tag." },
      limit: { description: "Quantas sugestões no máximo.", type: "integer", minimum: 1, default: 10 },
    },
    success: { status: 200, description: "As tags que começam com o texto.", schema: "TagSuggestion", list: true },
  },

  "GET /api/computer/screen": {
    tag: "Computador",
    summary: "Como está a tela do próprio computador",
    description: "Só a sessão: nem o link da agenda nem uma chave entram. Ver a tela é um WebSocket no mesmo caminho, só de leitura, aberto com um bilhete de uso único que o auth entrega em `POST /api/computer/screen-ticket`.",
    success: { status: 200, description: "Pronta, ligando ou indisponível, com o motivo.", schema: "ComputerScreenState" },
  },

  "GET /api/places": {
    tag: "Locais",
    summary: "Busca locais por texto",
    description: "Procura endereços e lugares (OpenStreetMap) só pelo texto: a posição da pessoa não é enviada. Com menos de 3 letras ou com o serviço de mapas fora do ar, devolve lista vazia.",
    query: {
      query: { description: "O que o usuário digitou: nome do lugar ou endereço." },
      limit: limit(10, 6),
    },
    success: { status: 200, description: "Os locais encontrados.", schema: "PlaceSuggestion", list: true },
  },

  "GET /api/ai/connections": {
    tag: "Conexões",
    summary: "Lista as contas conectadas no Composio",
    description: "As contas de serviços externos que o usuário ligou no Composio, com o `user_id` igual ao id dele no app. Sem a chave do Composio da pessoa no Vault, `configured` é `false` e a lista vem vazia; as demais rotas respondem 409.",
    success: { status: 200, description: "As contas do usuário.", schema: "ComposioConnections" },
  },

  "GET /api/ai/connections/toolkits": {
    tag: "Conexões",
    summary: "Busca serviços no catálogo do Composio",
    query: {
      query: { description: "O nome do serviço; vazio traz os mais usados." },
      limit: limit(50, 24),
    },
    success: { status: 200, description: "Os serviços encontrados.", schema: "ComposioToolkit", list: true },
    errors: { 404: "Composio não configurado neste ambiente." },
  },

  "GET /api/ai/connections/toolkits/{slug}": {
    tag: "Conexões",
    summary: "Detalha um serviço do Composio",
    description: "Metadados do serviço, contas do usuário ligadas a ele, links oficiais da documentação (MCP e toolkit), ferramentas disponíveis, situação do suporte no chat e estado do guia inicial.",
    success: { status: 200, description: "Os detalhes do serviço.", schema: "ComposioToolkitDetail" },
    errors: { 404: "Serviço não encontrado ou Composio não configurado neste ambiente." },
  },

  "POST /api/ai/connections/toolkits/{slug}/guide/refresh": {
    tag: "Conexões",
    summary: "Atualiza o guia inicial de um serviço do Composio",
    description: "Enfileira uma nova geração do guia inicial em português no `agents.db` quando não há geração ativa em andamento. O guia é compartilhado: cada serviço aceita até 3 atualizações em 7 dias (janela móvel); a primeira visita não conta. Enquanto a nova é gerada, ou se ela falhar, o estado traz o guia anterior.",
    success: { status: 200, description: "O estado atual do guia após solicitar a atualização.", schema: "ComposioToolkitGuideState" },
    errors: {
      404: "Serviço não encontrado ou Composio não configurado neste ambiente.",
      429: "O serviço já teve 3 atualizações do guia nos últimos 7 dias; `refreshAvailableAt` diz quando cabe a próxima.",
    },
  },

  "POST /api/ai/connections": {
    tag: "Conexões",
    summary: "Liga uma conta de um serviço",
    description: "O campo `kind` da resposta diz o próximo passo. `login`: `redirectUrl` é o endereço em que a pessoa autoriza a conta, pela configuração de autenticação do serviço no projeto Composio (cria a gerenciada pelo Composio se não houver); ao terminar, o Composio volta ao `callbackUrl` com `status=success` ou `status=failed` e, sem `callbackUrl` (o Android), mostra a própria página de fim. `key`: o serviço não tem login no Composio (Exa, Firecrawl) e `form` diz os dados a pedir. `connected`: a chamada trouxe esses dados em `credentials`, e a conta foi criada com eles no projeto do Composio da pessoa. O app não guarda os dados: eles vão ao worker cifrados e saem da caixa de pedidos com a resposta.",
    body: "StartComposioConnectionInput",
    success: { status: 200, description: "O próximo passo, ou a conta ligada.", schema: "StartComposioConnectionResult" },
    errors: {
      400: invalid,
      409: "Falta a chave do Composio da pessoa.",
      422: "O Composio não aceitou os dados de `credentials`.",
      503: "O par do vault não está configurado: não dá para enviar `credentials`.",
    },
  },

  "DELETE /api/ai/connections/{connectionId}": {
    tag: "Conexões",
    summary: "Desconecta uma conta do Composio",
    description: "Só a conta do próprio usuário. Remover a conexão no Composio não revoga todas as permissões no serviço.",
    success: { status: 204, description: "A conta foi desconectada." },
    errors: { 404: "Conta não encontrada ou Composio não configurado." },
  },

  "GET /api/ai/vault": {
    tag: "Vault",
    summary: "Lista as chaves que a pessoa guardou",
    description: "Um item por serviço da lista fixa, com a chave em vigor (`current`) e a nova ainda não aceita (`candidate`). Nenhum campo traz a chave: só os 4 últimos caracteres. `ready` é `false` quando o par do vault não está configurado. Só sessão: chave de acesso e chamada interna recebem 403.",
    success: { status: 200, description: "As chaves da pessoa.", schema: "Vault" },
  },

  "GET /api/ai/repositories": {
    tag: "Repositórios do agente",
    summary: "Lista os repositórios escolhidos",
    description: "Os repositórios em que o agente cria branch `agente/…`, faz commit nela, abre e atualiza o PR dela e cria e comenta issue e PR sem perguntar. `public` é o que se sabia ao escolher (`null`: não deu para conferir). Só sessão.",
    success: { status: 200, description: "Os repositórios da pessoa.", schema: "ChosenRepositories" },
  },

  "PUT /api/ai/repositories/{owner}/{repo}": {
    tag: "Repositórios do agente",
    summary: "Escolhe um repositório",
    description: "A API pergunta ao GitHub, sem chave nenhuma, se o repositório é público. Sendo público, ou sem dar para conferir, nada é gravado até o pedido vir com `confirmed: true`, depois de a pessoa ler o aviso. Só sessão.",
    body: "RepositoryConfirmationInput",
    success: { status: 200, description: "O repositório escolhido.", schema: "ChosenRepository" },
    errors: {
      400: invalid,
      409: "Falta a confirmação: `code: public_repository` (é público) ou `repository_visibility_unknown` (não deu para conferir).",
    },
  },

  "DELETE /api/ai/repositories/{owner}/{repo}": {
    tag: "Repositórios do agente",
    summary: "Remove um repositório escolhido",
    description: "Vale para a próxima ação, também numa execução em andamento. Só sessão.",
    success: { status: 204, description: "O repositório saiu, ou já não estava." },
    errors: { 400: invalid },
  },

  "GET /api/ai/providers": {
    tag: "Vault",
    summary: "Lista os provedores de modelos que a pessoa pode ligar",
    description: "Os provedores de chave única do catálogo que o worker publica, com os modelos, e a chave da pessoa em cada um (`connected` quando há uma em vigor e aceita). As APIs personalizadas da pessoa entram na mesma lista, com o cadastro em `custom`. Ligar e desligar é pelo vault, com o id do provedor no lugar de `{name}`. `published` é `false` antes da primeira publicação do catálogo. Só sessão.",
    success: { status: 200, description: "Os provedores.", schema: "Providers" },
  },

  "POST /api/ai/custom-providers": {
    tag: "Vault",
    summary: "Cadastra uma API personalizada",
    description: "Um provedor de modelos fora do catálogo, com o endereço, o formato da API (os nomes são os do pi) e os modelos. A chave não vem aqui: salve-a em `PUT /api/ai/vault/{name}` com o `id` devolvido. O primeiro modelo confere a chave e é o padrão. Só sessão.",
    body: "CreateCustomProviderInput",
    success: { status: 201, description: "A API cadastrada, ainda sem chave.", schema: "CustomProvider" },
    errors: {
      400: "Corpo inválido, endereço que não é `https` de um site público (`code: custom_provider_url`) ou um dado sensível no lugar de um texto (`code: sensitive_data`).",
      409: "Limite de APIs da pessoa (`code: custom_provider_limit`).",
    },
  },

  "PUT /api/ai/custom-providers/{id}": {
    tag: "Vault",
    summary: "Muda uma API personalizada",
    description: "Troca o nome, o formato e os modelos. O endereço não muda, porque a chave salva é dele: para outro endereço, remova e cadastre de novo. Só sessão.",
    body: "UpdateCustomProviderInput",
    success: { status: 200, description: "A API como ficou.", schema: "CustomProvider" },
    errors: { 400: "Corpo inválido ou um dado sensível no lugar de um texto (`code: sensitive_data`).", 404: "A API não existe para esta pessoa." },
  },

  "DELETE /api/ai/custom-providers/{id}": {
    tag: "Vault",
    summary: "Remove uma API personalizada",
    description: "Apaga o cadastro e a chave dela no vault. Só sessão.",
    success: { status: 204, description: "Removida." },
    errors: { 404: "A API não existe para esta pessoa." },
  },

  "GET /api/ai/free-usage": {
    tag: "Vault",
    summary: "Lê o uso grátis da pessoa",
    description: "Os pedidos grátis que a pessoa já usou do total único que o app oferece, e quantos restam (`limited`); `unlimited` para quem administra o app (o papel vem do auth, nunca do cliente); `off` quando este ambiente não tem o uso grátis. Só sessão.",
    success: { status: 200, description: "O uso grátis.", schema: "FreeUsage" },
  },

  "GET /api/ai/default-model": {
    tag: "Vault",
    summary: "Lê o modelo padrão da pessoa",
    description: "O modelo que as conversas e as tarefas da pessoa usam quando ela não escolhe outro, com o estado dele agora: `unset` (nenhum), `ready`, `missing_key` (sem chave aceita no provedor) ou `retired` (o modelo saiu do catálogo). O primeiro provedor ligado vira o padrão. Só sessão.",
    success: { status: 200, description: "O padrão.", schema: "DefaultModel" },
  },

  "PUT /api/ai/default-model": {
    tag: "Vault",
    summary: "Escolhe o modelo padrão da pessoa",
    description: "Grava o provedor, o modelo e o esforço. O provedor precisa ter uma chave aceita no vault e o modelo estar no catálogo publicado. Só sessão.",
    body: "SetDefaultModelInput",
    success: { status: 200, description: "O padrão gravado.", schema: "DefaultModel" },
    errors: {
      400: "Corpo inválido, provedor sem chave (`code: model_key_missing` ou `model_key_refused`), modelo fora do catálogo (`code: model_retired`) ou esforço que o modelo não tem (`code: invalid_input`).",
      503: "O catálogo de provedores ainda não foi publicado.",
    },
  },

  "GET /api/ai/router-model": {
    tag: "Vault",
    summary: "Lê o modelo do roteador da pessoa",
    description: "O modelo que a pessoa escolheu para o roteador e o caminho rápido do banco, com o estado dele agora: `app` (sem escolha, vale o do app), `ready`, `missing_key` (chave apagada), `refused` (chave recusada) ou `retired` (o modelo saiu do catálogo). Nos três últimos, os pedidos vão direto ao agente geral. `providers` diz quais provedores podem atender. Só sessão.",
    success: { status: 200, description: "A escolha.", schema: "RouterModel" },
  },

  "PUT /api/ai/router-model": {
    tag: "Vault",
    summary: "Escolhe o modelo do roteador da pessoa",
    description: "Grava o provedor e o modelo. Só o OpenRouter entra, porque é o único em que o app exige, em cada pedido, que nada seja guardado nem usado para treino; a pessoa precisa ter a chave aceita no vault e o modelo estar no catálogo publicado. Só sessão.",
    body: "SetRouterModelInput",
    success: { status: 200, description: "A escolha gravada.", schema: "RouterModel" },
    errors: {
      400: "Corpo inválido, outro provedor (`code: model_privacy_unsupported`), provedor sem chave (`code: model_key_missing` ou `model_key_refused`) ou modelo fora do catálogo (`code: model_retired`).",
      503: "O catálogo de provedores ainda não foi publicado.",
    },
  },

  "DELETE /api/ai/router-model": {
    tag: "Vault",
    summary: "Volta o roteador ao modelo do app",
    description: "Apaga a escolha da pessoa. Só sessão.",
    success: { status: 200, description: "Sem escolha.", schema: "RouterModel" },
  },

  "GET /api/ai/machines": {
    tag: "Computadores da pessoa",
    summary: "Lista os computadores da pessoa",
    description: "Os computadores em que o app `candeia` da pessoa já relatou, o que mais deu sinal primeiro. Cada um traz o nome, o sistema, a versão do app, `online` (com sinal nos últimos 3 minutos; calculado ao ler, sem status guardado), `lastSeenAt` e, por programa (`claude`, `opencode`, `codex`), a situação: `ready` (instalado e com a conta ligada), `signed_out` (instalado, sem conta) ou `missing` (não instalado). Cada um traz também os modelos que roda sozinho (`models`: nome, empresa, tamanho, se cabe, o estado, os bytes baixados e a falha do último pedido) e, em cada modelo, o `request` de longe que o app ainda não leu (`null` se não há; um pedido que venceu não aparece). O modelo que a pessoa pediu e o computador ainda não relatou aparece com `fit: null`. Cada modelo traz `ramGb` (a memória recomendada, em GB) e, quando é um sugerido, uma `description` curta. Nunca traz credencial, e-mail da conta, plano, caminho de arquivo nem o nome de usuário do sistema. A resposta traz também `catalog`: os modelos sugeridos (`id`, nome, empresa, `description`, tamanho no disco e `ramGb`), os mesmos para todos, para a tela listá-los antes de existir computador. O endereço e o hash do arquivo só vão no pedido ao computador. Só sessão.",
    success: { status: 200, description: "Os computadores e o catálogo de modelos que o app instala.", schema: "Machines" },
  },

  "PUT /api/ai/machines/{machineId}": {
    tag: "Computadores da pessoa",
    summary: "O app do computador relata a máquina",
    description: "O app relata ao abrir, quando algo muda e a cada minuto (o sinal de vida). `machineId` é um UUID que o app gera e guarda; repetir o relato atualiza a mesma linha e o último sinal. O corpo é fechado: `name` (até 40 caracteres, sem barra, arroba nem dois pontos), `os` (`linux`, `macos` ou `windows`), `appVersion` e `programs` (no máximo um por programa, com `state` e `version`; um programa `missing` não tem versão), `models` (obrigatório, pode ser vazio, até 100, sem repetir o `id`) e `handledRequestId` (o maior número de pedido de longe que o app já tratou, 0 se nenhum). Campo a mais é recusado e o formato sem `models` também. A resposta traz `requests`: os pedidos de baixar, parar ou apagar que o app deve cumprir (o de baixar traz em `model` o arquivo: tamanho, `sha256` e de onde vem) (os não confirmados que ainda valem, por 24 h), que voltam a cada relato até o app confirmar com `handledRequestId`. Cada pessoa guarda até 10 computadores; o 11º é recusado. Um computador removido que relata de novo volta à lista. Só sessão.",
    body: "MachineReport",
    success: { status: 200, description: "O computador como ficou guardado.", schema: "MachineReportResult" },
    errors: {
      400: "Corpo inválido ou id que não é um UUID.",
      409: "A pessoa já tem o máximo de computadores e este é novo (`code: machine_limit_reached`).",
    },
  },

  "PUT /api/ai/machines/{machineId}/models/{modelId}/request": {
    tag: "Computadores da pessoa",
    summary: "Pede de longe que o computador baixe ou apague um modelo, ou pare o download",
    description: "A pessoa grava um desejo, um por modelo (o último vale): `{ action: \"download\" | \"stop\" | \"delete\" }`. Para baixar, o `id` é o de um modelo sugerido, o de um que o próprio computador relatou ou o de uma versão do Ollama (`ollama~nome~versão`, como em `GET /api/ai/ollama-models/tags`), que a API confere no registro do Ollama; parar e apagar valem no modelo que o computador relatou ou que já se pediu. Não há como mandar endereço, arquivo ou caminho. O app lê o pedido na resposta do próximo relato e confirma com `handledRequestId`; o resultado é o estado do modelo no relato seguinte (baixando, pronto, parado ou parado com a `failure`; o apagado sai do relato, ou fica `ready` com `in_use` se estava respondendo). Repetir o mesmo pedido devolve o mesmo, sem número novo; baixar o que já está pronto ou baixando e parar o que não baixa não grava nada. Sem o app lendo por 24 h o pedido vence. Só sessão.",
    body: "MachineModelRequest",
    success: { status: 200, description: "O computador como ficou, com o pedido no modelo.", schema: "MachineRequestResult" },
    errors: {
      400: "Corpo inválido, id de computador que não é um UUID ou id de modelo fora do formato.",
      404: "O computador não existe para esta pessoa, o modelo não está nele nem é conhecido (`code: model_not_on_machine`) ou não existe no Ollama (`code: ollama_model_not_found`).",
      409: "O modelo não cabe na memória livre desse computador (`code: model_does_not_fit`) ou ele já tem o máximo de modelos (`code: model_limit_reached`).",
      422: "A versão do Ollama não é um arquivo que o computador roda (`code: ollama_model_not_supported`).",
      502: "O Ollama não respondeu (`code: ollama_unavailable`).",
    },
  },

  "POST /api/ai/machines/{machineId}/turns": {
    tag: "Computadores da pessoa",
    summary: "Manda uma mensagem a um modelo do computador",
    description: "A pessoa escolhe, no web, um modelo `ready` de um computador ligado e escreve (ADR 0093). O corpo é fechado: `id` (UUID que o cliente sorteia: a chave de idempotência, o id do turno e, na conversa nova, o id da sessão no computador), `modelId`, `message` (sem os segredos conhecidos, como no relato), `projectId` (só na primeira mensagem; sem ele vale o projeto padrão das ações de IA da pessoa (`Geral`)) e `sessionId` (o id da conversa que esta continua; só o computador que guarda o histórico dela a continua). A API cria a conversa `local` (programa `local-model`, com o computador guardado nela) e o turno aberto em `preparing`, grava a ordem para o app e responde com o id da conversa, que o web abre com `GET /api/requests/{requestId}`: o turno vira `running` e o texto vai aparecendo em `draft` quando o computador aceita e começa. Reenviar o mesmo `id` devolve a mesma resposta (`created: false`), mesmo depois de o app aceitar, e nunca roda o turno duas vezes; o mesmo `id` com outro conteúdo é recusado. A API nunca roda, baixa nem carrega modelo. Só sessão.",
    body: "MachineTurnInput",
    success: { status: 200, description: "A conversa e o turno aceitos.", schema: "MachineTurnAccepted" },
    errors: {
      400: `${invalid} Ou o id do computador não é um UUID.`,
      404: "O computador não existe para esta pessoa, ou a conversa não existe, é de outro usuário ou não é de um modelo do computador.",
      409: "`code: machine_offline` (sem sinal há mais de 3 minutos), `model_not_ready` (o computador não relatou o modelo `ready`), `conversation_elsewhere` (a conversa é de outro computador), `turn_open` (a conversa ainda responde) ou `turn_id_reused` (o `id` serviu a outra mensagem).",
    },
  },

  "GET /api/ai/machines/{machineId}/orders": {
    tag: "Computadores da pessoa",
    summary: "O app espera as ordens da pessoa (long poll)",
    description:
      "Só do app do computador, com a sessão da pessoa (ADR 0093). Responde `text/event-stream` e acaba sozinho: na primeira leva de ordens (um frame `data:` por ordem, com `id` o número dela) ou em cerca de 25 s sem nenhuma, quando o app chama de novo. Um app por computador escuta de cada vez: o poll novo encerra o anterior. Comentários `: keep-alive` mantêm a conexão viva. A ordem entregue volta no poll seguinte até o app aceitá-la; ordem de turno vence em 120 s. O poll não conta nos 10 streams por pessoa e não renova o sinal de vida do computador (quem faz isso é o relato `PUT /api/ai/machines/{machineId}`).",
    success: { status: 200, description: "O stream; o `data` de cada frame é uma `MachineOrder` (`turn`, `stop`, `folders` ou `link_folder`; as duas de pasta não se aceitam: respondem-se em `/folders/{requestId}/answer`).", schema: "MachineOrder", contentType: "text/event-stream" },
    errors: { 400: "O id do computador não é um UUID.", 404: "O computador não existe para esta pessoa." },
  },

  "POST /api/ai/machines/{machineId}/orders/{orderId}/accept": {
    tag: "Computadores da pessoa",
    summary: "O app aceita a ordem, o \"sim\" que a API dá uma vez só",
    description: "O app só roda a ordem depois de `accepted: true`. A passagem de `pending` para aceita é atômica e só vale dentro da validade (120 s): ordem vencida ou cancelada responde `accepted: false` com o motivo (`expired`, `cancelled` ou `unknown`) e nunca roda; a API fecha o turno que ela abriu como falho, com o texto do motivo. Aceitar de novo a mesma ordem, do mesmo computador, repete o \"sim\". Só sessão.",
    success: { status: 200, description: "Se o app pode rodar a ordem.", schema: "MachineOrderAcceptance" },
    errors: { 400: "O id do computador não é um UUID ou o número da ordem não é válido." },
  },

  "POST /api/ai/machines/{machineId}/folders": {
    tag: "Computadores da pessoa",
    summary: "Lê as pastas dentro de uma pasta do computador",
    description: "A API pede ao app do computador, pelo long poll das ordens, e espera até 15 s pela resposta (ADR 0102); nada é gravado. `path` é relativo à pasta pessoal de quem usa o computador (vazio é ela mesma) e nunca leva `/` no começo, `..` nem pasta oculta. Vêm até 300 pastas, por nome, cada uma com se tem um repositório git e o projeto ligado a ela naquele computador; `truncated` diz que há mais. Só sessão.",
    body: "MachineFoldersInput",
    success: { status: 200, description: "A pasta e as que há dentro dela.", schema: "MachineFolders" },
    errors: {
      400: `${invalid} Ou o id do computador não é um UUID.`,
      404: "O computador não existe para esta pessoa.",
      409: "`code: machine_offline`, `machine_no_answer` (o app não respondeu a tempo), `folder_not_found` (não existe ou não se abre), `folder_failed` ou `folders_busy` (pedidos demais esperando).",
    },
  },

  "POST /api/ai/machines/{machineId}/folders/open": {
    tag: "Computadores da pessoa",
    summary: "Liga um projeto a uma pasta do computador",
    description: "O app liga o projeto da pessoa à pasta naquele computador (ADR 0102). O caminho não é gravado no servidor, só que aquele computador tem uma pasta do projeto. Se o projeto já tem outra pasta naquele computador, a resposta é `project_has_folder` até a pessoa confirmar com `replace: true`. Repetir é seguro. Só sessão.",
    body: "OpenMachineFolderInput",
    success: { status: 200, description: "O projeto ligado à pasta.", schema: "OpenedMachineFolder" },
    errors: {
      400: `${invalid} Ou o id do computador não é um UUID.`,
      404: "O computador ou o projeto não existe para esta pessoa.",
      409: "`code: project_has_folder`, `folder_not_found`, `machine_offline`, `machine_no_answer`, `folder_failed` ou `folders_busy`.",
    },
  },

  "POST /api/ai/machines/{machineId}/folders/{requestId}/answer": {
    tag: "Computadores da pessoa",
    summary: "O app responde um pedido de pasta",
    description: "Só do app do computador, com a sessão da pessoa (ADR 0102): `requestId` é o `id` da ordem `folders` ou `link_folder` que o long poll trouxe. O corpo é fechado e só leva nomes de pasta, nunca um caminho. Só sessão.",
    body: "MachineFolderAnswer",
    success: { status: 204, description: "Entregue a quem esperava." },
    errors: { 400: invalid, 404: "Ninguém espera mais por essa resposta." },
  },

  "DELETE /api/ai/machines/{machineId}": {
    tag: "Computadores da pessoa",
    summary: "Remove um computador da lista",
    description: "Só a dona remove, e remover é esquecer: se o app daquele computador continua aberto, o próximo sinal o põe de volta na lista. Só sessão.",
    success: { status: 204, description: "Removido." },
    errors: { 404: "O computador não existe para esta pessoa." },
  },

  "GET /api/ai/ollama-models": {
    tag: "Computadores da pessoa",
    summary: "Procura modelos no Ollama",
    description: "Os modelos da biblioteca pública do Ollama que casam com as palavras, na ordem dela, até 30: nome, descrição (em inglês, como o Ollama a escreve), tamanhos, capacidades e downloads. Os que só rodam na nuvem do Ollama ficam de fora. A API lê a página do Ollama com as palavras e mais nada, e a guarda por 10 minutos. Só sessão.",
    query: { q: { description: "As palavras, de 2 a 60 letras." } },
    success: { status: 200, description: "Os modelos achados; a lista pode ser vazia.", schema: "OllamaSearch" },
    errors: { 400: "A busca é curta ou longa demais.", 502: "O Ollama não respondeu (`code: ollama_unavailable`)." },
  },

  "GET /api/ai/ollama-models/tags": {
    tag: "Computadores da pessoa",
    summary: "Lista as versões de um modelo do Ollama",
    description: "As versões que o computador consegue baixar, até 60, cada uma com o `id` que o pedido de baixar leva, o tamanho no disco e a memória recomendada (`ramGb`). As de nuvem e as que só rodam em MLX ficam de fora. Só sessão.",
    query: { name: { description: "O nome como a busca o devolve: `modelo` ou `autor/modelo`." } },
    success: { status: 200, description: "As versões.", schema: "OllamaTags" },
    errors: {
      400: "O nome não é válido.",
      404: "O modelo não existe no Ollama (`code: ollama_model_not_found`).",
      502: "O Ollama não respondeu (`code: ollama_unavailable`).",
    },
  },

  "GET /api/ai/agents": {
    tag: "Agentes da pessoa",
    summary: "Lista os agentes da pessoa",
    description: "Os agentes na ordem da tela (quem recebe pedidos e depois o Verificador e o Subagente), os prontos que ela removeu, os exemplos cujo nome ela ainda não usa e o Roteador com o modelo dele, que se escolhe em `/api/ai/router-model`. Os cinco prontos nascem na primeira leitura. Só sessão.",
    success: { status: 200, description: "Os agentes.", schema: "PersonAgents" },
  },

  "POST /api/ai/agents": {
    tag: "Agentes da pessoa",
    summary: "Cria um agente ou traz de volta um pronto removido",
    description: "Sem `origin` nasce um agente que recebe pedidos; com ele volta o pronto removido. O nome tem até 30 caracteres e é único sem contar maiúsculas, acentos e espaços nas pontas; \"Conversa\" e \"Roteador\" são do app. \"Quando usar\" (até 200) é obrigatório para quem recebe pedidos, \"Como trabalhar\" vai até 2.000, e há no máximo 30 que recebem pedidos. O modelo precisa dar para usar agora; o do Verificador, só do OpenRouter. Os textos passam pelo sanitizador. Só sessão.",
    body: "CreatePersonAgentInput",
    success: { status: 201, description: "O agente criado.", schema: "PersonAgent" },
    errors: {
      400: "Corpo inválido, dado sensível (`code: sensitive_data`), texto recusado (`code: agent_name_required`, `agent_name_too_long`, `agent_when_required`, `agent_when_too_long` ou `agent_how_too_long`) ou modelo que não dá para usar (`code: model_key_missing`, `model_key_refused`, `model_retired`, `model_privacy_unsupported` ou `invalid_input`).",
      409: "Nome já usado (`code: agent_name_taken`), limite de agentes (`code: agent_limit_reached`) ou pronto que a pessoa já tem (`code: agent_origin_in_use`).",
      503: "O catálogo de provedores ainda não foi publicado.",
    },
  },

  "PATCH /api/ai/agents/{agentId}": {
    tag: "Agentes da pessoa",
    summary: "Edita um agente",
    description: "Muda só o que vier; `model: null` volta a seguir a conversa. O campo que não vale para o tipo do agente é ignorado: o Verificador só muda nome, ícone e modelo, e o Subagente também o \"Como trabalhar\". As regras de texto e de modelo são as da criação, e o modelo só é conferido quando muda. Só sessão.",
    body: "UpdatePersonAgentInput",
    success: { status: 200, description: "O agente como ficou.", schema: "PersonAgent" },
    errors: {
      400: "Corpo inválido, dado sensível, texto recusado ou modelo que não dá para usar, com os mesmos `code` da criação.",
      404: "O agente não existe para esta pessoa.",
      409: "Nome já usado (`code: agent_name_taken`).",
      503: "O catálogo de provedores ainda não foi publicado.",
    },
  },

  "DELETE /api/ai/agents/{agentId}": {
    tag: "Agentes da pessoa",
    summary: "Remove um agente",
    description: "O criado pela pessoa é apagado. O que vem com o app fica fora da lista, sem o modelo, e só volta quando ela o recria. Só sessão.",
    success: { status: 204, description: "Removido." },
    errors: { 404: "O agente não existe para esta pessoa." },
  },

  "GET /api/ai/skills/available": {
    tag: "Agentes da pessoa",
    summary: "Lista as skills de um repositório do GitHub",
    description: "Lê as pastas com `SKILL.md` do endereço, sem instalar nada. `state` diz se a skill dá para instalar (`new`), já está (`installed`), mudou no repositório (`update`) ou vem com o app (`app`), e `url` é o texto dela na versão lida (`commit`). Só repositório público, e nada da pessoa vai no pedido ao GitHub. Só sessão.",
    query: { source: { description: "`dono/repositório`, o endereço do repositório, de uma pasta ou de um `SKILL.md` dele no GitHub." } },
    success: { status: 200, description: "As skills do endereço.", schema: "AvailableSkills" },
    errors: {
      400: "Endereço inválido (`code: skill_source_invalid`), repositório grande demais (`skill_repository_too_large`) ou nenhuma skill que dê para instalar (`skill_invalid` ou `skill_too_large`).",
      404: "O repositório, o ramo ou a pasta não existe (`code: skill_source_not_found`), ou não há skill ali (`skill_none_found`).",
      429: "O GitHub pediu para esperar (`code: skill_github_busy`).",
      503: "O GitHub não respondeu (`code: skill_github_unavailable`).",
    },
  },

  "POST /api/ai/skills": {
    tag: "Agentes da pessoa",
    summary: "Instala uma skill",
    description: "Grava os textos da pasta `path` no `commit` que a lista devolveu; a skill não muda sozinha depois. Instalar de novo a mesma pasta troca a versão e guarda o id. Imagens, links e textos grandes demais ficam de fora (`skippedFiles`). Nenhum agente a usa até a pessoa ligá-la nele (`skills` do agente). Só sessão.",
    body: "InstallSkillInput",
    success: { status: 201, description: "A skill instalada.", schema: "SkillInstallation" },
    errors: {
      400: "Corpo inválido, endereço inválido (`code: skill_source_invalid`), skill sem nome ou descrição (`skill_invalid`) ou grande demais (`skill_too_large`).",
      404: "O repositório, o commit ou a skill não existe (`code: skill_source_not_found` ou `skill_none_found`).",
      409: "Já há uma skill com esse nome (`code: skill_name_taken`) ou a pessoa chegou ao limite (`skill_limit_reached`).",
      429: "O GitHub pediu para esperar (`code: skill_github_busy`).",
      503: "O GitHub não respondeu (`code: skill_github_unavailable`).",
    },
  },

  "POST /api/ai/skills/created": {
    tag: "Agentes da pessoa",
    summary: "Cria uma skill",
    description: "Guarda uma skill que a pessoa escreveu. O nome vira minúsculas sem acento, com hífen no lugar do espaço, e as três partes viram o `SKILL.md`. `source` e `url` voltam vazios: ela não tem repositório. Nenhum agente a usa até a pessoa ligá-la nele (`skills` do agente). Só sessão.",
    body: "SkillTextInput",
    success: { status: 201, description: "A skill criada.", schema: "InstalledSkill" },
    errors: {
      400: "Corpo inválido, dado sensível (`code: sensitive_data`) ou texto recusado (`code: skill_name_required`, `skill_name_invalid`, `skill_name_too_long`, `skill_description_required`, `skill_description_too_long`, `skill_instructions_required` ou `skill_instructions_too_long`).",
      409: "Já há uma skill com esse nome (`code: skill_name_taken`) ou a pessoa chegou ao limite (`skill_limit_reached`).",
    },
  },

  "PUT /api/ai/skills/{skillId}": {
    tag: "Agentes da pessoa",
    summary: "Edita uma skill criada",
    description: "Troca o nome, a descrição e as instruções de uma skill que a pessoa escreveu. O id fica, então os agentes que a usam passam a ler o texto novo. Só sessão.",
    body: "SkillTextInput",
    success: { status: 200, description: "A skill como ficou.", schema: "InstalledSkill" },
    errors: {
      400: "Corpo inválido, dado sensível (`code: sensitive_data`) ou texto recusado, com os mesmos `code` de criar.",
      404: "A skill não existe para esta pessoa.",
      409: "A skill veio do GitHub (`code: skill_not_editable`) ou já há outra com esse nome (`skill_name_taken`).",
    },
  },

  "DELETE /api/ai/skills/{skillId}": {
    tag: "Agentes da pessoa",
    summary: "Remove uma skill instalada ou criada",
    description: "Apaga a skill e os textos dela; os agentes que a usavam deixam de tê-la. Só sessão.",
    success: { status: 204, description: "Removida." },
    errors: { 404: "A skill não existe para esta pessoa." },
  },

  "GET /api/ai/skills/{skillId}/files": {
    tag: "Agentes da pessoa",
    summary: "Lê os arquivos de uma skill",
    description: "O `SKILL.md` e todos os arquivos de apoio, com o texto de cada um. `skillId` é o id de uma skill instalada ou criada, ou o do recurso de uma que vem com o app (`skill.tdd`). Só sessão.",
    success: { status: 200, description: "Os arquivos, com o `SKILL.md` primeiro.", schema: "ReadableFiles" },
    errors: { 404: "A skill não existe para esta pessoa." },
  },

  "GET /api/ai/roles/{role}/files": {
    tag: "Agentes da pessoa",
    summary: "Lê as instruções de um acesso",
    description: "O `AGENTS.md` que o app dá a todo agente com o acesso `role` (`organizador`, `researcher` ou `coder`). O nome e o \"Como trabalhar\" do agente entram depois dele. Só sessão.",
    success: { status: 200, description: "Os arquivos, com o `AGENTS.md` primeiro.", schema: "ReadableFiles" },
    errors: { 404: "O acesso não existe." },
  },

  "PUT /api/ai/vault/{name}": {
    tag: "Vault",
    summary: "Salva uma chave",
    description: "A API cifra a chave, grava e deixa na fila para o worker conferir. A anterior continua valendo até a nova ser aceita. Só sessão.",
    body: "SaveVaultKeyInput",
    success: { status: 202, description: "A chave foi gravada e vai ser conferida.", schema: "VaultEntry" },
    errors: {
      400: invalid,
      404: "Nome fora da lista de serviços e dos provedores do catálogo.",
      429: "Gravações demais na última hora; `retryAfterSeconds` diz a espera.",
      503: "O vault não está pronto neste ambiente (`code: vault_not_ready`); nada foi gravado.",
    },
  },

  "DELETE /api/ai/vault/{name}": {
    tag: "Vault",
    summary: "Apaga uma chave",
    description: "Remove a chave em vigor e a que esperava conferência. Só sessão.",
    success: { status: 204, description: "A chave foi apagada, ou já não havia." },
    errors: { 404: "Nome fora da lista de serviços e dos provedores do catálogo, sem chave salva." },
  },

  "GET /api/artifacts": {
    tag: "Artefatos",
    summary: "Lista artefatos",
    description: "Os artefatos do usuário. Com `scope=global`, os globais do `type` informado, que vale para todos.",
    query: {
      type: { description: "Só artefatos deste tipo.", enum: ARTIFACT_TYPES },
      scope: { description: "`global` lista os artefatos globais; exige `type`.", enum: ["global"] },
      tag,
      q: search,
      taskId: { description: "Só os artefatos que aparecem nesta tarefa." },
      projectId: projectFilter,
      limit: limit(100),
    },
    success: { status: 200, description: "Os artefatos que passam nos filtros.", schema: "Artifact", list: true },
    errors: { 400: invalid },
  },
  "POST /api/artifacts": {
    tag: "Artefatos",
    summary: "Cria um artefato",
    description: "Sem `type`, é texto livre. Em `food`, `data.inputText` é o que foi comido e os nutrientes são calculados depois. `projectId` põe o artefato num projeto do usuário; sem ele, fica no projeto da tarefa em que nasce ou em `diario`. A execução do agente que cria (a que o crachá do auth diz, a partir do token da execução) vira `createdByRunId`.",
    body: "CreateArtifactRequest",
    success: { status: 201, description: "O artefato foi criado.", schema: "CreatedArtifact" },
    errors: { 400: invalid, 409: idempotencyClash, 422: idempotencyReuse },
    idempotent: true,
  },
  "GET /api/artifacts/{artifactId}": {
    tag: "Artefatos",
    summary: "Lê um artefato",
    description:
      "O artefato de Sono traz também `previousNight` (`{ date, data }` ou nulo), calculada na hora e nunca guardada: a noite do mesmo dono com a maior `date` anterior à desta, até 7 dias antes. Noite sem `date` tem `previousNight` nulo. As listas não trazem o campo. `view` é a tela do artefato em blocos (ADR 0074), dos tipos que têm uma: também só vem na leitura. O `ETag` é o resumo do corpo inteiro.",
    success: { status: 200, description: "O artefato, com as tarefas em que aparece.", schema: "Artifact" },
    errors: { 404: "Artefato não encontrado." },
    conditional: true,
  },
  "PATCH /api/artifacts/{artifactId}": {
    tag: "Artefatos",
    summary: "Edita um artefato",
    description: "Envie `expectedRevision` e o que muda. `data` só vem junto com `type` e substitui o conteúdo inteiro. Com `Idempotency-Key`, repetir a chamada que já deu certo responde 204 de novo, sem editar outra vez (a retomada de uma execução do agente repete a chamada com a revisão que leu).",
    body: "UpdateArtifactRequest",
    success: { status: 204, description: "O artefato foi editado." },
    errors: { 400: invalid, 404: "Artefato não encontrado.", 409: stale, 422: idempotencyReuse },
    idempotent: true,
  },
  "PUT /api/artifacts/{artifactId}/bookmark": {
    tag: "Artefatos",
    summary: "Salva o artefato em Salvos ou o tira de lá",
    description: "`bookmarked: true` põe o artefato em Salvos (`bookmarkedAt` passa a ter o instante, que ordena a lista) e `false` o tira. Vale a última gravação: repetir o mesmo valor não muda nada, e salvar o que já está salvo mantém o instante. Não é edição do conteúdo: não muda `revision` nem `updatedAt` e não pede `expectedRevision`.",
    body: "SetArtifactBookmarkInput",
    success: { status: 204, description: "O artefato foi salvo ou tirado de Salvos." },
    errors: { 400: invalid, 404: "Artefato não encontrado." },
  },
  "DELETE /api/artifacts/{artifactId}": {
    tag: "Artefatos",
    summary: "Apaga um artefato",
    success: { status: 204, description: "O artefato foi apagado." },
    errors: { 404: "Artefato não encontrado." },
  },

  "GET /api/projects": {
    tag: "Projetos",
    summary: "Lista os projetos",
    description: "Os projetos do usuário: `diario` primeiro e os outros por nome. O `diario` nasce na primeira leitura de quem ainda não tem nenhum. Cada um vem com a descrição, o repositório do GitHub (`null` sem um) e os computadores em que tem uma pasta (só na sessão; com outra credencial, `[]`); o caminho da pasta o servidor não sabe.",
    success: { status: 200, description: "Os projetos do usuário.", schema: "ProjectSummary", list: true },
  },
  "POST /api/projects": {
    tag: "Projetos",
    summary: "Cria um projeto",
    description: "O nome vale sem os espaços das pontas: de 1 a 60 caracteres, único por usuário sem distinguir maiúsculas de minúsculas (`diario` já existe para todos). `description` e `repository` são opcionais; o repositório vale como `dono/nome` ou como o endereço dele no GitHub, e não libera nada ao agente (isso é `PUT /api/ai/repositories/{owner}/{repo}`). Com `Idempotency-Key`, repetir a chamada que já deu certo devolve o mesmo projeto em vez do 409 (a retomada de uma execução do agente repete a chamada).",
    body: "CreateProjectInput",
    success: { status: 201, description: "O projeto foi criado.", schema: "Project" },
    errors: { 400: invalid, 409: "O usuário já tem um projeto com esse nome (ou a chave de idempotência está em uso por uma chamada em andamento).", 422: idempotencyReuse },
    idempotent: true,
  },

  "GET /api/projects/mark-catalog": {
    tag: "Projetos",
    summary: "Lê o catálogo da marca do projeto",
    description: "Os glifos (com os traços), as categorias e as cores que a marca de um projeto pode ter (ADR 0034), na ordem da escolha, com a grade e a espessura do desenho. O mesmo para todos, inclusive o visitante do link da agenda. A `version` é também o `ETag`.",
    success: { status: 200, description: "O catálogo.", schema: "ProjectMarkCatalog" },
    conditional: true,
  },

  "GET /api/projects/{projectId}": {
    tag: "Projetos",
    summary: "Mostra um projeto",
    description: "A descrição do projeto e o começo das listas de tarefas e de artefatos dele, da mexida mais recentemente para a mais antiga, com o total de cada uma. Os passos ficam de fora e uma série aparece uma vez só. O visitante do link da agenda não lê projetos.",
    query: {
      taskLimit: { description: "Quantas tarefas trazer.", type: "integer", minimum: 1, maximum: 10000, default: 10 },
      artifactLimit: { description: "Quantos artefatos trazer.", type: "integer", minimum: 1, maximum: 10000, default: 10 },
    },
    success: { status: 200, description: "O projeto.", schema: "ProjectDetail" },
    errors: { 400: invalid, 404: "Projeto não encontrado." },
  },
  "PATCH /api/projects/{projectId}": {
    tag: "Projetos",
    summary: "Muda um projeto",
    description: "A descrição vale sem os espaços das pontas, com até 2000 caracteres; vazia apaga a que havia. `repository` vale como `dono/nome` ou como o endereço dele no GitHub, e `null` o tira; não libera nem revoga nada do agente. O nome não muda.",
    body: "UpdateProjectInput",
    success: { status: 200, description: "O projeto como ficou.", schema: "ProjectInfo" },
    errors: { 400: invalid, 404: "Projeto não encontrado." },
  },

  "GET /api/recurrences": {
    tag: "Séries",
    summary: "Lista as séries",
    success: { status: 200, description: "As séries do usuário.", schema: "Recurrence", list: true },
  },
  "POST /api/recurrences": {
    tag: "Séries",
    summary: "Cria uma série",
    description: "A regra diz quando cada ocorrência acontece; `template` é a tarefa que cada uma copia, sem a janela.",
    body: "CreateRecurrenceInput",
    success: { status: 201, description: "A série foi criada.", schema: "CreatedRecurrence" },
    errors: { 400: invalid, 404: "Projeto do modelo não encontrado (não existe ou não é do usuário).", 409: idempotencyClash, 422: idempotencyReuse },
    idempotent: true,
  },
  "GET /api/recurrences/{recurrenceId}": {
    tag: "Séries",
    summary: "Lê uma série",
    success: { status: 200, description: "A série, com o template como foi guardado.", schema: "Recurrence" },
    errors: { 404: "Série não encontrada." },
  },
  "PATCH /api/recurrences/{recurrenceId}": {
    tag: "Séries",
    summary: "Edita uma série",
    description: "Envie `expectedRevision` e os campos da regra que mudam. `template`, se vier, substitui o template inteiro. Com `Idempotency-Key`, repetir a chamada que já deu certo responde 204 de novo, sem editar outra vez (a retomada de uma execução do agente repete a chamada com a revisão que leu).",
    body: "UpdateRecurrenceInput",
    success: { status: 204, description: "A série foi editada." },
    errors: { 400: invalid, 404: "Série ou projeto do modelo não encontrado.", 409: stale, 422: idempotencyReuse },
    idempotent: true,
  },
  "DELETE /api/recurrences/{recurrenceId}": {
    tag: "Séries",
    summary: "Apaga uma série",
    success: { status: 204, description: "A série foi apagada." },
    errors: { 404: "Série não encontrada." },
  },

  "POST /api/requests": {
    tag: "Pedidos ao agente",
    summary: "Manda uma mensagem ao chat",
    description: "A mensagem vira um turno de conversa no `agents.db`, que o worker roda: o roteamento escolhe consulta, escrita, configuração ou o agente geral, que cria ou altera tarefas e artefatos. Sem `sessionId` nasce a conversa; com o id de uma conversa, acrescenta um turno a ela. A resposta (`requestId` é o id da conversa, o mesmo em toda mensagem) chega antes de o trabalho terminar: acompanhe em `GET /api/requests/{requestId}`. Reenviar o mesmo `clientMessageId` devolve o turno já aceito.",
    body: "StartRequestInput",
    success: { status: 202, description: "O turno foi aceito.", schema: "StartedRequest" },
    errors: { 400: invalid, 404: "`sessionId` não é uma conversa deste usuário, ou o `projectId` não é de um projeto dele.", 503: agentRuntimeOff },
  },
  "POST /api/requests/edit": {
    tag: "Pedidos ao agente",
    summary: "Pede a edição da entidade aberta",
    description: "O pedido vale só para a entidade informada (ADR 0006): o worker o roda como uma execução `entity-edit` do `agents.db` (a de `agent-file-edit` para uma skill ou um agente, só do dono) e `requestId` é o id da execução. O servidor confere o `entityType` contra a entidade real.",
    body: "StartEditRequestInput",
    success: { status: 202, description: "O pedido foi aceito.", schema: "StartedRequest" },
    errors: { 400: invalid, 503: agentRuntimeOff },
  },
  "GET /api/requests/model/options": {
    tag: "Pedidos ao agente",
    summary: "Lista os modelos do modo modelo, por empresa",
    description: "Os modelos que os provedores da pessoa oferecem, por empresa, cada um com as conexões e o que se pode escolher nelas, e a escolha padrão (ADR 0019). O modelo grátis do app entra pela conexão `free` enquanto a pessoa tem saldo (sempre, para o administrador, com os outros modelos do OpenRouter), e `free` diz quanto resta.",
    success: { status: 200, description: "As opções do seletor.", schema: "ModelOptions" },
    errors: { 404: modelOff },
  },
  "GET /api/requests/model/claude-code/commands": {
    tag: "Pedidos ao agente",
    summary: "Lista os comandos / do Claude Code da assinatura",
    description: "Os comandos que o `claude` desta máquina anuncia (nativos, skills e comandos do usuário, do projeto e dos plugins), sem os que só funcionam no terminal dele (ADR 0037). Só o dono desta máquina os vê: o usuário que o auth devolve para a chave de acesso que a máquina guarda (ADR 0037).",
    success: { status: 200, description: "Os comandos.", schema: "ClaudeCommands" },
    errors: { 404: "O Claude Code da assinatura não está ligado neste servidor, o `claude` não tem login, ou quem pede não é o dono desta máquina." },
  },
  "GET /api/requests/commands": {
    tag: "Pedidos ao agente",
    summary: "Lista os comandos / que a pessoa pode mandar no chat",
    description: "Os comandos que vão como mensagem em `POST /api/requests` e o servidor entende (ADR 0106): os da conversa (`/compact` e, com a chave do Composio no vault, `/email`) e um por skill e por servidor MCP que algum agente da pessoa tem ligado; o servidor MCP que pede chave só aparece com ela aceita no vault. `agents` diz os agentes que têm o comando, e só um deles atende a mensagem; vazio quando ele não é de um agente. A skill com o nome de outro comando sai como `skill:nome`. Os comandos que a própria tela executa (`/model`, `/tarefa`) não estão aqui.",
    success: { status: 200, description: "Os comandos.", schema: "PersonChatCommands" },
  },
  "POST /api/requests/model": {
    tag: "Pedidos ao agente",
    summary: "Manda uma mensagem ao modelo escolhido",
    description: "O modelo escolhido (provedor, modelo e esforço) conversa e usa a agenda como ferramentas do worker (ADR 0019); a mensagem é um turno de conversa do `agents.db`. Reenviar o mesmo `clientMessageId` devolve o pedido já aceito; `sessionId` continua a conversa, e as trocas anteriores da sessão vão junto. Com as ferramentas da agenda ligadas, cada pessoa fala com o próprio modelo; no Claude Code, quem não é o dono da máquina recebe 403 (a resposta de acesso negado de toda a API). O provedor `claude_code` (o Claude Code da assinatura, ADR 0037) roda com as permissões do dono desta máquina: só o dono, o usuário que o auth devolve para a chave de acesso que a máquina guarda, o usa, sempre; sem a chave, com a chave recusada ou com o auth fora do ar ele não liga.",
    body: "StartModelRequestInput",
    success: { status: 202, description: "O pedido foi aceito.", schema: "Request" },
    errors: { 400: `${invalid} Ou o provedor não está ligado, ou o modelo não está na lista dele.`, 404: `${modelOff} Ou \`sessionId\` não é uma conversa deste usuário.`, 503: agentRuntimeOff },
  },
  "POST /api/requests/voice": {
    tag: "Pedidos ao agente",
    summary: "Transforma uma fala em tarefa",
    description: "A fala vira uma execução `voice` do `agents.db`, e a execução gera a tarefa; `requestId` é o id dela. A tarefa criada aparece em `entities` de `GET /api/requests/{requestId}`. Reenviar o mesmo `clientMessageId` devolve o pedido já aceito.",
    body: "StartVoiceRequestInput",
    success: { status: 202, description: "O pedido foi aceito.", schema: "StartedRequest" },
    errors: { 400: invalid, 503: agentRuntimeOff },
  },
  "GET /api/requests": {
    tag: "Pedidos ao agente",
    summary: "Lista os pedidos do usuário",
    query: { limit: limit(50, 20) },
    success: { status: 200, description: "Os pedidos, do mais novo para o mais antigo.", schema: "Request", list: true },
    errors: { 400: invalid },
  },
  "GET /api/external-writes": {
    tag: "Pedidos de aprovação",
    summary: "Lista os pedidos de aprovação de uma execução, de uma conversa ou os que esperam a pessoa",
    description: "Só o dono enxerga. Informe `runId`, `threadId` ou `pending=true`, um só.",
    query: {
      runId: { type: "string", description: "A execução." },
      threadId: { type: "string", description: "A conversa." },
      pending: { type: "boolean", description: "`true`: só os que esperam a pessoa, de qualquer execução, sem o vencido nem o anulado." },
    },
    success: { status: 200, description: "Os pedidos, do mais antigo para o mais novo.", schema: "ExternalWriteRequestList" },
    errors: { 400: invalid },
  },
  "POST /api/external-writes/{requestId}/approval": {
    tag: "Pedidos de aprovação",
    summary: "Aprova um pedido de aprovação",
    description: "Grava o sim da pessoa. O worker executa exatamente o que foi gravado, uma vez, sem passar pelo modelo. Repetir não muda nada.",
    success: { status: 200, description: "O pedido de aprovação como ficou.", schema: "ExternalWriteRequest" },
    errors: { 404: "Pedido de aprovação não encontrado (não existe ou não é do usuário).", 409: "O pedido de aprovação já foi recusado ou venceu." },
  },
  "POST /api/external-writes/{requestId}/rejection": {
    tag: "Pedidos de aprovação",
    summary: "Recusa um pedido de aprovação",
    description: "Nada é enviado ao serviço. Repetir não muda nada.",
    success: { status: 200, description: "O pedido de aprovação como ficou.", schema: "ExternalWriteRequest" },
    errors: { 404: "Pedido de aprovação não encontrado (não existe ou não é do usuário).", 409: "O pedido de aprovação já foi aprovado ou venceu." },
  },
  "POST /api/external-writes/{requestId}/permission": {
    tag: "Pedidos de aprovação",
    summary: "Aprova um pedido de aprovação e passa a permitir a mesma ação no repositório",
    description: "O \"sempre permitir neste repositório\": grava, numa transação só, a aprovação e a permissão daquela operação naquele repositório, tiradas do pedido gravado. Repositório público, ou que não deu para conferir, só com `confirmed: true`. Só sessão.",
    body: "RepositoryConfirmationInput",
    success: { status: 200, description: "O pedido de aprovação como ficou.", schema: "ExternalWriteRequest" },
    errors: {
      400: "Esta ação não pode ser sempre permitida (fora do catálogo, `.github/`, parâmetro desconhecido ou destino indeterminado), ou o corpo é inválido.",
      404: "Pedido de aprovação não encontrado (não existe ou não é do usuário).",
      409: "O pedido de aprovação já tinha sido decidido sem liberar nada, ou falta a confirmação: `code: public_repository` ou `repository_visibility_unknown`.",
    },
  },
  "GET /api/ai/permissions": {
    tag: "Repositórios do agente",
    summary: "Lista as permissões dadas",
    description: "O que a pessoa marcou como \"sempre permitir\": operação, repositório e quando. Os repositórios escolhidos ficam em `/api/ai/repositories`. Só sessão.",
    success: { status: 200, description: "As permissões da pessoa.", schema: "ExternalWritePermissions" },
  },
  "DELETE /api/ai/permissions/{service}/{operation}/{owner}/{repo}": {
    tag: "Repositórios do agente",
    summary: "Remove uma permissão dada",
    description: "Vale para a próxima ação, também numa execução em andamento. Só sessão.",
    success: { status: 204, description: "A permissão saiu, ou já não existia." },
    errors: { 400: invalid },
  },
  "GET /api/requests/scheduled": {
    tag: "Pedidos ao agente",
    summary: "Lista as tarefas agendadas do usuário",
    description:
      "As tarefas agendadas (um agente com o agendamento, no `agents.db`), da mais nova para a mais antiga, cada uma com o agendamento, o próximo instante e as execuções mais recentes; o histórico completo (50) vem em `GET /api/requests/scheduled/{taskId}`. Só o dono enxerga. A lista de tarefas (`/api/tasks/tracked`) não traz mais tarefas agendadas.",
    success: { status: 200, description: "As tarefas agendadas.", schema: "ScheduledTask", list: true },
  },
  "POST /api/requests/scheduled": {
    tag: "Pedidos ao agente",
    summary: "Cria uma tarefa agendada",
    description:
      "Um nome, uma instrução para a IA, um projeto e um agendamento (ADR 0036). Pede a mesma permissão de um pedido ao assistente. A criada pela sessão da pessoa nasce aguardando a primeira execução; a criada por agente (chave de acesso ou token de execução) nasce em `awaiting_activation`, sem próxima execução, até a pessoa ativá-la (ADR 0081). Agendamento incompleto ou inválido, execuções a menos de 15 minutos uma da outra e uma regra sem vez pela frente são recusados com a frase em português em `error`.",
    body: "CreateScheduledTaskInput",
    success: { status: 201, description: "A tarefa agendada foi criada.", schema: "CreatedTask" },
    errors: { 400: invalid, 404: "Projeto não encontrado (não existe ou não é do usuário).", 409: "Já há 20 tarefas agendadas ativas (ou, na criação por agente, 20 aguardando ativação), ou outra requisição com a mesma `Idempotency-Key` ainda está em andamento.", 422: idempotencyReuse },
    idempotent: true,
  },
  "GET /api/requests/scheduled/{taskId}": {
    tag: "Pedidos ao agente",
    summary: "Lê uma tarefa agendada",
    description: "A tarefa agendada com o agendamento, o próximo instante devido e as 50 execuções mais recentes, numa resposta só. Só o dono enxerga.",
    success: { status: 200, description: "A tarefa agendada.", schema: "ScheduledTask" },
    errors: { 404: "Tarefa agendada não encontrada (não existe, não é do usuário ou não é uma tarefa agendada)." },
  },
  "PUT /api/requests/scheduled/{taskId}": {
    tag: "Pedidos ao agente",
    summary: "Edita uma tarefa agendada",
    description:
      "Substitui nome, instrução, projeto (sem `projectId`, a tarefa vai para `diario`) e agendamento, com as validações da criação; um corpo só com `schedule` troca o agendamento e mantém o resto. Um agendamento diferente do gravado conta o próximo instante de novo, abandona a nova tentativa que esperava (e a que a execução aberta ganharia) e faz a de uma única vez já encerrada voltar a aguardar; o mesmo agendamento não é revalidado. Pede a mesma permissão de um pedido ao assistente.",
    body: "UpdateScheduledTaskInput",
    success: { status: 204, description: "A tarefa agendada foi editada." },
    errors: {
      400: invalid,
      404: "Tarefa agendada ou projeto não encontrado (não existe, não é do usuário ou não é uma tarefa agendada).",
      409: "A tarefa encerrada (ou rodando um \"Executar agora\" além do teto) voltaria a aguardar e já há 20 tarefas agendadas ativas.",
    },
  },
  "DELETE /api/requests/scheduled/{taskId}": {
    tag: "Pedidos ao agente",
    summary: "Cancela uma tarefa agendada",
    description:
      "\"Cancelar rotina\" (ADR 0045): cancela a execução aberta e tira a tarefa agendada, que deixa de disparar e de contar entre as ativas. A thread dela (o `taskId` é o id da thread) e as execuções já feitas ficam, e a thread vai para Finalizadas (`finished`), de onde a pessoa pode devolvê-la a Aguardando revisão. A de uma vez que já disparou e acabou era thread comum: sai do agendamento e a situação dela não muda. O que a IA criou ou alterou fica. Pede a mesma permissão de um pedido ao assistente.",
    success: { status: 204, description: "A tarefa agendada foi cancelada." },
    errors: { 404: "Tarefa agendada não encontrada (não existe, não é do usuário ou não é uma tarefa agendada)." },
  },
  "POST /api/requests/scheduled/{taskId}/runs": {
    tag: "Pedidos ao agente",
    summary: "Executa agora uma tarefa agendada",
    description:
      "Cria uma execução agendada (`scheduled-run` do `agents.db`, no projeto da agendada), que o worker roda como as do horário. O `runId` é lido como uma execução (`/api/agent-runs/{runId}`) e cancelado como um pedido (`/api/requests/{runId}/cancel`). A tarefa agendada fica `running` enquanto a execução está aberta; o próximo horário marcado não muda. Pede a mesma permissão de um pedido ao assistente e não tem corpo. Só a sessão da pessoa; na que aguarda ativação, roda uma vez sem ativar.",
    success: { status: 202, description: "A execução foi aceita.", schema: "StartedScheduledRun" },
    errors: { 404: "Tarefa agendada não encontrada (não existe, não é do usuário ou não é uma tarefa agendada).", 409: "Já há uma execução em andamento, ou outra requisição com a mesma `Idempotency-Key` ainda está em andamento.", 422: idempotencyReuse },
    idempotent: true,
  },
  "POST /api/requests/scheduled/{taskId}/activation": {
    tag: "Pedidos ao agente",
    summary: "Ativa uma tarefa agendada que aguarda ativação",
    description:
      "A tarefa agendada que um agente cria (chave de acesso, token de execução ou o chat) ou edita fica com o status `awaiting_activation`: não roda, não tem próxima execução e não conta no teto de ativas. Só a sessão da pessoa a ativa: o próximo horário conta de agora e o teto de ativas vale aqui. A que já está ativa fica como está. Não tem corpo.",
    success: { status: 204, description: "A tarefa agendada está ativa." },
    errors: { 400: "O agendamento não tem mais vez nenhuma (por exemplo, o horário da de uma única vez já passou).", 404: "Tarefa agendada não encontrada (não existe, não é do usuário ou não é uma tarefa agendada).", 409: "Já há o máximo de tarefas agendadas ativas." },
  },
  "PUT /api/requests/local/{sessionId}": {
    tag: "Pedidos ao agente",
    summary: "Relata a conversa com o Claude Code local",
    description:
      "O desktop relata a conversa com um programa da máquina da pessoa (rota `local`, ADR 0032), autenticado pela sessão do usuário (sem chave de dispositivo). O corpo diz qual foi o programa (`program`, obrigatório: `claude`, `opencode`, `codex` ou `local-model`), e a identidade da conversa é o usuário, o programa e o id da sessão nele (`sessionId`); no `local-model` cada turno traz também o `model` e o corpo traz `machineId` (o computador que guarda o histórico, o mesmo `id` de `PUT /api/ai/machines/{machineId}`; obrigatório nele, recusado nos demais, guardado na criação e nunca trocado), e um turno aberto pode levar em `answer` o texto escrito até agora, que o pedido mostra em `draft` (o fim troca o rascunho pela resposta). A primeira chamada cria a conversa `local` do `agents.db` (o `taskId` da resposta é o id dela, lido por `GET /api/requests/{requestId}`) no `projectId` do corpo (obrigatório nela; o projeto precisa ser do usuário), com o título por código da primeira mensagem, e a API guarda o `sessionId` para o desktop retomar a sessão (`localSessionId` no pedido). As seguintes acrescentam os turnos do corpo, cada um pelo `id` que o desktop deu (reenviar não duplica) e levam o turno aberto adiante pela tabela de transições (`preparing`, `running`, `waiting`, `completed`, `failed`, `cancelled`, `interrupted`): o turno que a API já tem fechado nunca é reaberto (o relato atrasado responde 200 com o status que ela guarda, em `turns`), e um turno que não vem no corpo nunca é apagado. Um turno novo com outro turno ainda aberto fecha o anterior como `interrupted`. A resposta de texto e o rastro (ferramenta e resumo curto, nunca a saída inteira) só são gravados quando o turno termina; mensagem, resposta e rastro saem sem os segredos conhecidos (`bdk_...`, `Bearer`, chaves de OpenAI, Anthropic, GitHub e AWS, tokens do 1Password, JWT, blocos de chave privada e `NOME_DO_SEGREDO=valor`), com tetos de tamanho (400 acima deles). Todo relato é sinal de vida: um turno aberto sem relato por 5 minutos é fechado como `interrupted` pela varredura do worker. A API não cria job, worker nem fila nessa rota, e o cancelamento de um turno local pela API (`POST /api/requests/{requestId}/cancel`) responde 409: só o desktop cancela, salvo o turno de um modelo do computador que o web pediu (ADR 0093). O corpo aceita até 512 KiB (teto no gateway de autenticação).",
    body: "LocalChatReport",
    success: { status: 200, description: "A conversa local (`taskId` é o id dela), se esta chamada a criou e o status que a API guarda de cada turno do corpo.", schema: "LocalChatReportResult" },
    errors: {
      400: `${invalid} Ou é a primeira chamada e não traz \`projectId\`.`,
      404: "O `projectId` não é um projeto deste usuário.",
    },
  },
  "GET /api/requests/{requestId}": {
    tag: "Pedidos ao agente",
    summary: "Acompanha um pedido",
    description:
      "Os passos com o estado de cada um, o que o pedido criou ou alterou e, no fim, a resposta. O `agents.db` responde primeiro e o armazenamento antigo, para o id que ele não conhece. O id de uma conversa devolve a conversa inteira, com os turnos; o id de um turno (a execução) devolve a conversa dele, e o `id` da resposta é o da conversa.",
    success: { status: 200, description: "O pedido como está agora.", schema: "Request" },
    errors: { 404: "Pedido não encontrado." },
  },
  "PUT /api/requests/{requestId}/project": {
    tag: "Pedidos ao agente",
    summary: "Põe a conversa num projeto",
    description:
      "A conversa nasce em `diario` e só passa a outro projeto quando a pessoa pede no chat; o agente chama isto com o nome que ela disse (sem ligar para caixa, acento ou o prefixo \"projeto\") ou o id. Um nome que não existe responde 200 com `moved: false` e a lista dos projetos, e nada muda. Vale para a conversa do `agents.db` (o id dela ou o de um turno) e para a do armazenamento antigo; a execução avulsa (voz, edição, alimento) não é conversa e responde 404.",
    body: "SetConversationProjectInput",
    success: { status: 200, description: "`moved: true` com o projeto que ficou, ou `moved: false` com os projetos que existem. `message` é a frase pronta.", schema: "ConversationProjectResult" },
    errors: { 400: invalid, 404: "Conversa não encontrada (não existe, não é do usuário ou não é uma tarefa de chat)." },
  },
  "PUT /api/requests/{requestId}/skip-review": {
    tag: "Pedidos ao agente",
    summary: "Grava a escolha da conversa: Revisada, Guardada ou nenhuma",
    description:
      "A escolha da conversa de chat para os proximos turnos, uma de tres que se excluem (os icones Revisada e Guardada embaixo da ultima resposta do chat). `choice: \"reviewed\"` (Revisada, o padrao, a chave \"Pular revisão\" que já existia): o turno que termina bem deixa a situação `reviewed`. `choice: \"bookmarked\"` (Guardada): todo turno deixa `bookmarked`, até o que falha ou é interrompido. `choice: \"to_review\"` (os dois desligados): todo turno deixa `to_review`. Com a conversa fora de um turno, a situação muda na hora; com um turno em andamento só a escolha muda, e o fim do turno grava a situação. `skipReview` (`false` para revisão, que é o que a pessoa pedindo no chat \"manda esta conversa para revisão\" usa; `true` para Revisada) continua aceito no lugar de `choice`, nunca os dois. Vale a última gravação. Na conversa do `agents.db` (o id dela ou o de um turno) a escolha mora nos metadados da conversa.",
    body: "SetConversationSkipReviewInput",
    success: { status: 200, description: "A escolha que ficou (`skipReview`, `bookmarked`, `choice`), a situação da conversa (quando ela já terminou o turno) e `message`, a frase pronta.", schema: "ConversationSkipReviewResult" },
    errors: { 400: invalid, 404: "Conversa não encontrada (não existe, não é do usuário ou não é uma tarefa de chat)." },
  },
  "POST /api/requests/{requestId}/cancel": {
    tag: "Pedidos ao agente",
    summary: "Cancela um pedido",
    description:
      "Para o que o agente ainda não terminou; o que já foi gravado fica. Numa conversa cancela o turno aberto mais antigo (os que esperam atrás dele seguem), e o id de um turno cancela esse turno. Um turno já em andamento só recebe o pedido: a resposta traz o pedido `running` com o progresso `Cancelando` até o worker cumprir (em geral em poucos segundos; os clientes consultam de novo), e um turno ainda na fila é cancelado na hora. Sem nada aberto, responde 200 com o pedido como está. A execução agendada se cancela como um pedido; a voz e a edição também. Não se cancelam (409): o pedido que calcula um alimento (apague o artefato) e a conversa local (`local`, o turno `local-chat-turn`), que só o desktop cancela. A exceção é o turno de um modelo do computador (`local-model`) que o web pediu por `POST /api/ai/machines/{machineId}/turns`: a API o fecha na hora como `cancelled`, com o texto já escrito, e manda a ordem de parar ao computador, que interrompe o `llama-server` desse turno.",
    success: { status: 200, description: "O pedido, já cancelado, com o cancelamento pedido (`Cancelando`) ou no estado final em que estava.", schema: "Request" },
    errors: { 404: "Pedido não encontrado.", 409: "O pedido calcula um alimento (apague o artefato para interrompê-lo) ou é uma conversa local cujo turno não foi pedido pelo web, que só o desktop cancela." },
  },

  "GET /api/ai/config": {
    tag: "Configuração do agente",
    summary: "Lista as skills e os agentes",
    description: ownerOnly,
    success: { status: 200, description: "Os arquivos da pasta de skills e agentes, sem o texto.", schema: "AgentFileList" },
  },
  "GET /api/ai/config/file": {
    tag: "Configuração do agente",
    summary: "Lê o texto de um arquivo",
    description: `O texto como está agora, ou o último conhecido se o arquivo sumiu. ${ownerOnly}`,
    query: { path: { description: "Caminho do arquivo dentro da pasta, como veio na listagem.", required: true } },
    success: { status: 200, description: "O texto do arquivo.", schema: "AgentFileText" },
    errors: { 400: invalid, 404: "Arquivo não encontrado." },
  },
  "GET /api/ai/config/backups": {
    tag: "Configuração do agente",
    summary: "Lista os backups de um arquivo",
    description: `Cada mudança guarda o texto anterior, até 50 por arquivo. ${ownerOnly}`,
    query: { path: { description: "Caminho do arquivo dentro da pasta, como veio na listagem.", required: true } },
    success: { status: 200, description: "Os backups, do mais novo para o mais antigo.", schema: "AgentFileBackupList" },
    errors: { 400: invalid, 404: "Arquivo não encontrado." },
  },
  "POST /api/ai/config/restore": {
    tag: "Configuração do agente",
    summary: "Restaura um backup",
    description: `O texto substituído também vira backup, então a restauração se desfaz. ${ownerOnly}`,
    body: "RestoreAgentFileRequest",
    success: { status: 201, description: "O arquivo foi restaurado; a resposta é a listagem atualizada.", schema: "AgentFileList" },
    errors: { 400: invalid, 404: "Arquivo ou backup não encontrado." },
  },
  "POST /api/ai/config/edit-request": {
    tag: "Configuração do agente",
    summary: "Pede ao agente uma edição num arquivo",
    description: `O agente avalia o impacto antes de editar: se a mudança comprometer o fluxo dos pedidos, não edita e explica o risco. É uma execução \`agent-file-edit\` do \`agents.db\`, que o worker faz na pasta \`AGENT_FILES_DIR\` (montada nele, senão a execução falha); acompanhe em \`GET /api/requests/{requestId}\`. ${ownerOnly}`,
    body: "AgentFileEditRequest",
    success: { status: 202, description: "O pedido foi aceito.", schema: "Request" },
    errors: { 400: invalid, 404: "O arquivo não existe na pasta de skills e agentes.", 503: agentRuntimeOff },
  },

  "GET /api/agent-runs": {
    tag: "Execuções de agente",
    summary: "Lista as execuções de agente",
    description: "As execuções do usuário, da mais nova para a mais antiga.",
    query: { projectId: projectFilter, limit: limit(100, 50) },
    success: { status: 200, description: "As execuções.", schema: "AgentRun", list: true },
    errors: { 400: invalid, 503: agentRuntimeOff },
  },
  "POST /api/agent-runs": {
    tag: "Execuções de agente",
    summary: "Abre uma execução de agente",
    description: "Enfileira uma execução do agente geral para o worker, numa thread: a própria (nova, no projeto de `projectId` ou no projeto padrão da pessoa) ou a de `threadId` (do usuário, senão 404; o projeto é o dela e não se combina com `projectId` nem `conversationId`). O que o agente criar fica no projeto. `conversationId` faz dela o próximo turno de uma conversa (`chat`) do usuário: os turnos de uma conversa rodam um por vez, na ordem, o projeto é o da conversa (um `projectId` diferente é 400) e o `Idempotency-Key` é a identidade do turno (repetir a mesma devolve o mesmo turno). A conversa que não existe, é de outro usuário ou é local responde 404; nenhuma rota cria a conversa ainda. Acompanhe em `GET /api/agent-runs/{runId}/stream`.",
    body: "CreateAgentRunInput",
    success: { status: 201, description: "A execução foi aberta e espera o worker.", schema: "AgentRun" },
    errors: { 400: "Corpo inválido, ou o `projectId` não é o da conversa.", 404: "O projeto ou a conversa não existe ou é de outro usuário.", 503: agentRuntimeOff },
    idempotent: true,
  },
  "GET /api/agent-runs/{runId}": {
    tag: "Execuções de agente",
    summary: "Detalha uma execução de agente",
    description: "A execução, o projeto dela e as tarefas e os artefatos que ela criou (`createdByRunId`). Duas consultas independentes juntadas pela API: não há `JOIN` entre `agents.db` e `app.db`.",
    success: { status: 200, description: "A execução e o que ela criou.", schema: "AgentRunDetail" },
    errors: { 404: "Execução não encontrada (não existe ou é de outro usuário).", 503: agentRuntimeOff },
  },
  "POST /api/agent-runs/{runId}/cancel": {
    tag: "Execuções de agente",
    summary: "Cancela uma execução de agente",
    description: "Uma execução que ainda espera na fila para na hora (`cancelled`). Uma que roda no worker, outro processo, só vê o pedido na consulta do cancelamento, a cada 2 s por padrão (`WORKER_AGENTS_CANCEL_POLL_MS`, independente do lease): a resposta é `requested` e `maxLatencyMs` diz a espera de pior caso.",
    success: { status: 200, description: "O que o pedido fez: `cancelled`, `requested` ou `finished` (já tinha acabado).", schema: "CancelAgentRunResult" },
    errors: { 404: "Execução não encontrada.", 503: agentRuntimeOff },
  },
  "PUT /api/agent-runs/{runId}/situation": {
    tag: "Execuções de agente",
    summary: "Define a situação da execução de agente que terminou (compatibilidade)",
    description: "Para revisar, revisada ou guardada, gravada na thread da execução (ADR 0045): `to_review` é Aguardando revisão, `bookmarked` é Reservadas e `reviewed` é Finalizadas. Quem decide direto é `PUT /api/threads/{threadId}/situation`. Vale a última gravação.",
    body: "SetTaskSituationInput",
    success: { status: 200, description: "A execução, com a situação da thread dela na linguagem antiga em `meta.situation`.", schema: "AgentRun" },
    errors: { 400: invalid, 404: "Execução não encontrada (não existe ou é de outro usuário).", 409: "A execução ainda está aberta (`queued` ou `running`).", 503: agentRuntimeOff },
  },
  "GET /api/threads": {
    tag: "Execuções de agente",
    summary: "Lista as threads",
    description: "A thread é o fio a que toda execução pertence (ADR 0045): a conversa de chat, a sessão local, a tarefa agendada (a rotina) e a execução avulsa. Da atividade mais recente para a mais antiga. O status que a thread mostra é o da última execução. `situation` filtra por Aguardando revisão (`awaiting_review`, que traz também a thread antiga sem situação), Reservadas (`reserved`), Rotinas (`routines`) ou Finalizadas (`finished`). Toda thread tem situação e projeto. `schedule` diz se a thread é uma tarefa agendada em pé: `once` é a agendada de uma vez que ainda não terminou, `repeat` e `cron` são a rotina.",
    query: {
      situation: { description: "`awaiting_review`, `reserved`, `routines` ou `finished`.", type: "string" },
      projectId: projectFilter,
      cursor: { description: "O `nextCursor` da página anterior.", type: "string" },
      limit: limit(100, 30),
    },
    success: { status: 200, description: "Uma página de threads e o cursor da próxima.", schema: "ThreadPage" },
    errors: { 400: invalid, 503: agentRuntimeOff },
  },
  "GET /api/threads/{threadId}": {
    tag: "Execuções de agente",
    summary: "Lê uma thread com as execuções dela",
    description: "A thread, o status da última execução e as execuções (as 200 mais recentes, da mais antiga para a mais nova), cada uma com o próprio status.",
    success: { status: 200, description: "A thread e as execuções.", schema: "ThreadDetail" },
    errors: { 404: "Thread não encontrada (não existe ou é de outro usuário).", 503: agentRuntimeOff },
  },
  "PUT /api/threads/{threadId}/situation": {
    tag: "Execuções de agente",
    summary: "Decide a situação da thread",
    description: "Aguardando revisão, Reservadas ou Finalizadas (`null` não existe mais; Rotinas é do servidor e não se escolhe). Vale a última gravação, com execução aberta ou não. Uma mensagem nova numa conversa em Reservadas ou Finalizadas a devolve a Aguardando revisão. A thread de uma tarefa agendada em pé (a rotina e a agendada de uma vez que ainda não terminou: `schedule` não nulo) recusa a troca; a saída é cancelar a rotina (`DELETE /api/requests/scheduled/{taskId}`, com o id da thread).",
    body: "SetThreadSituationInput",
    success: { status: 200, description: "A thread com a situação nova.", schema: "ThreadDetail" },
    errors: { 400: invalid, 404: "Thread não encontrada (não existe ou é de outro usuário).", 409: "A thread é uma tarefa agendada em pé e não muda de situação.", 503: agentRuntimeOff },
  },
  "GET /api/agent-runs/{runId}/updates": {
    tag: "Execuções de agente",
    summary: "Lê as atualizações de uma execução, em páginas",
    description: "As atualizações com `seq` maior que `after`, em ordem. Mesmo cursor do stream, para quem não usa SSE.",
    query: {
      after: { description: "O `seq` da última atualização que o cliente viu; sem ele, desde o começo.", type: "integer", minimum: 0 },
      limit: limit(500, 200),
    },
    success: { status: 200, description: "Uma página, o cursor para a próxima e se a execução já acabou.", schema: "AgentRunUpdatesPage" },
    errors: { 400: invalid, 404: "Execução não encontrada.", 503: agentRuntimeOff },
  },
  "GET /api/agent-runs/{runId}/stream": {
    tag: "Execuções de agente",
    summary: "Acompanha uma execução em tempo real (SSE)",
    description:
      "Responde `text/event-stream`: cada frame tem `id` (o `seq`) e `data` (uma `AgentRunUpdate` em JSON). Reconectar com `Last-Event-ID` (o `EventSource` o manda sozinho) ou `?after=` entrega de uma vez o que se perdeu: o log fica no `agents.db`, sem broker. O stream fecha depois da atualização `run.finished`; pedir o de uma execução que já acabou, sem nada depois do cursor, responde 204, que o `EventSource` entende como \"não reconecte\". Comentários `: keep-alive` chegam a cada 15 s sem atualização.",
    query: { after: { description: "O cursor da primeira conexão; nas reconexões vale o `Last-Event-ID`.", type: "integer", minimum: 0 } },
    success: { status: 200, description: "O stream; o `data` de cada frame é uma `AgentRunUpdate`.", schema: "AgentRunUpdate", contentType: "text/event-stream" },
    errors: { 400: invalid, 404: "Execução não encontrada.", 429: "A pessoa já tem 10 streams abertos; feche um (outra aba ou tela) e tente de novo.", 503: agentRuntimeOff },
  },
};
