import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, expect, test, vi } from "vitest";
import { agentRunsRoutes, agentRunStreamRoute, pendingAgentRunRoutes, agentRunStreamUrl, cancelAgentRun, createAgentRun, getAgentRun, getAgentRunDeploy, getAgentRunDeployStepLog, listAgentRuns, listAgentRunUpdates, setAgentRunSituation } from "./agent-runs";
import { getThread, listThreads, setThreadSituation, threadsRoutes } from "./threads";
import { agentFilesRoutes, listAgentFiles, listAgentFileBackups, readAgentFileText, requestAgentFileEdit, restoreAgentFileBackup } from "./agent-files";
import { createArtifact, deleteArtifact, editArtifact, getArtifact, listArtifacts, setArtifactBookmark, artifactsRoutes } from "./artifacts";
import { createPersonAgent, listPersonAgents, personAgentsRoutes, removePersonAgent, updatePersonAgent } from "./person-agents";
import {
  createPersonSkill, installPersonSkill, listAvailableSkills, personSkillsRoutes, readRoleFiles, readSkillFiles, removePersonSkill, updatePersonSkill,
} from "./person-skills";
import { listMachineFolders, listMachines, machinesRoutes, openMachineFolder, removeMachine, requestMachineModel } from "./machines";
import { listOllamaTags, ollamaModelsRoutes, searchOllamaModels } from "./ollama-models";
import { placesRoutes, searchPlaces } from "./places";
import { computerRoutes, getComputerScreenState } from "./computer";
import { connectionsRoutes, connectWithKey, deleteConnection, getConnectionToolkitDetail, listConnections, refreshConnectionToolkitGuide, searchConnectionToolkits, startConnection } from "./connections";
import { createProject, getProject, getProjectMarkCatalog, listProjects, projectsRoutes, updateProjectDescription } from "./projects";
import { createTask, deleteTask, tasksRoutes, getTask, listAgenda, listTrackedTasks, suggestTags, updateTask } from "./tasks";
import { cancelRequest, getChatCommands, getClaudeCommands, getRequest, listRequests, getModelOptions, requestsRoutes, sendModelMessage, setConversationReview, startEditRequest, startRequest, startVoiceRequest } from "./requests";
import { requestTranscription, transcriptionRoutes } from "./transcription";
import { createRecurrence, deleteRecurrence, editRecurrence, getRecurrence, listRecurrences, recurrencesRoutes } from "./recurrences";
import { activateScheduledTask, createScheduledTask, deleteScheduledTask, getScheduledTask, listScheduledTasks, runScheduledTask, scheduledTasksRoutes, updateScheduledTask } from "./scheduled-tasks";
import { deleteVaultKey, listVaultKeys, saveVaultKey, vaultRoutes } from "./vault";
import { chooseRepository, externalRepositoriesRoutes, listChosenRepositories, removeRepository } from "./external-repositories";
import { listExternalPermissions, externalPermissionsRoutes, removeExternalPermission } from "./external-permissions";
import { allowExternalWrite, approveExternalWrite, externalWritesRoutes, listExternalWrites, rejectExternalWrite } from "./external-writes";
import {
  clearRouterModel, createCustomProvider, getDefaultModel, getFreeUsage, getRouterModel, listProviders, providersRoutes, removeCustomProvider, setDefaultModel, setRouterModel,
  updateCustomProvider,
} from "./providers";

/**
 * Cobertura das rotas da API no cliente do web. O catálogo (`documentedOperations`, em `apps/api`) é a lista de rotas
 * documentadas; cada área do cliente declara, função por função, a rota que ela chama. Este teste confere os dois
 * sentidos e, para cada função declarada, que ela de fato chama essa rota.
 *
 * O catálogo é lido como texto, não importado: os controllers que ele referencia puxariam o Nest para dentro da
 * suíte do web. As chaves têm sempre a forma `"METODO /caminho": {`, então a expressão regular basta.
 */

// Sob jsdom o `URL` global resolve contra uma base http: por isso o caminho sai de `dirname` (ver theme-tokens.test.ts).
const CATALOG = join(dirname(fileURLToPath(import.meta.url)), "../../../../api/src/common/openapi-operations.ts");

function documentedRoutes(): string[] {
  const source = readFileSync(CATALOG, "utf8");
  return [...source.matchAll(/^\s*"((?:GET|POST|PATCH|PUT|DELETE) \/[^"]*)":\s*\{/gm)].map((match) => match[1]);
}

// Rota declarada com `{param}` contra a chamada real, que usa `ID` no lugar de cada parâmetro.
const concrete = (route: string): string => route.replace(/\{[^}]+\}/g, "ID");

const declaredRoutes: string[] = [
  ...Object.values(agentRunsRoutes),
  ...Object.values(threadsRoutes),
  agentRunStreamRoute,
  ...Object.values(agentFilesRoutes),
  ...Object.values(artifactsRoutes),
  ...Object.values(tasksRoutes),
  ...Object.values(placesRoutes),
  ...Object.values(connectionsRoutes),
  ...Object.values(computerRoutes),
  ...Object.values(projectsRoutes),
  ...Object.values(recurrencesRoutes),
  ...Object.values(requestsRoutes),
  ...Object.values(scheduledTasksRoutes),
  ...Object.values(transcriptionRoutes),
  ...Object.values(vaultRoutes),
  ...Object.values(externalRepositoriesRoutes),
  ...Object.values(externalPermissionsRoutes),
  ...Object.values(providersRoutes),
  ...Object.values(personAgentsRoutes),
  ...Object.values(personSkillsRoutes),
  ...Object.values(machinesRoutes),
  ...Object.values(ollamaModelsRoutes),
  ...Object.values(externalWritesRoutes),
];

/**
 * Rotas do catálogo que o web não chama: quem chama é outro cliente. A extensão do navegador
 * (`apps/extension/src/api.ts`) guarda a página lida por `daily-reading`; o serviço local de transcrição reserva,
 * renova e entrega os pedidos pelas três rotas `transcription-worker`, com a chave de dispositivo; o MCP (`apps/mcp`)
 * põe a conversa num projeto, a pedido da pessoa no chat, pela ferramenta `set_conversation_project`, guarda a noite de sono e o treino lidos do relógio pelas `save_sleep_night` e `save_workout` e salva o lote de tarefas, notas e séries do agente pela `apply_changes` (`POST /api/agent/changes`); o pipeline local de deploy relata a execução por `deploy-report`, com a chave de dispositivo de deploy; o desktop relata o chat local pela rota `requests/local` (ADR 0032).
 */
const otherClientRoutes: string[] = [
  "POST /api/tasks/daily-reading",
  "POST /api/tasks/daily-reading/whatsapp-summary",
  "POST /api/agent/changes",
  "POST /api/tasks/sleep-night",
  "POST /api/tasks/workout",
  "POST /api/transcription-worker/next",
  "POST /api/transcription-worker/lease",
  "POST /api/transcription-worker/deliver",
  "PUT /api/deploy-report/runs/{runId}",
  "PUT /api/deploy-report/runs/{runId}/steps/{stepId}/log",
  "PUT /api/requests/{requestId}/project",
  "PUT /api/requests/local/{sessionId}",
  "PUT /api/ai/machines/{machineId}",
  // O app do computador espera as ordens, pega cada pedido ao modelo dele e devolve o que ele respondeu (ADR 0107).
  "GET /api/ai/machines/{machineId}/orders",
  "POST /api/ai/machines/{machineId}/generations/{generationId}/claim",
  "POST /api/ai/machines/{machineId}/generations/{generationId}/output",
  // E responde às leituras de pasta que a pessoa pediu de longe (ADR 0102).
  "POST /api/ai/machines/{machineId}/folders/{requestId}/answer",
];

test("o leitor do catálogo acha as rotas documentadas", () => {
  expect(documentedRoutes().length, "nenhuma rota lida do catálogo").toBeGreaterThan(0);
});

test("toda rota documentada tem uma função no cliente", () => {
  const missing = documentedRoutes().filter((route) => !declaredRoutes.includes(route) && !otherClientRoutes.includes(route));
  expect(missing, "rotas documentadas sem função no cliente da API").toEqual([]);
});

test("toda rota que o cliente declara existe no catálogo", () => {
  const unknown = declaredRoutes.filter((route) => !documentedRoutes().includes(route));
  expect(unknown, "rotas declaradas no cliente que o catálogo não tem").toEqual([]);
});

test("as rotas pendentes do backend ainda nao existem no catalogo (quando existirem, passam para as declaradas)", () => {
  expect(Object.values(pendingAgentRunRoutes).filter((route) => documentedRoutes().includes(route)), "rotas pendentes que o catálogo já tem").toEqual([]);
});

test("as rotas de outros clientes existem no catálogo e o web não as declara", () => {
  expect(otherClientRoutes.filter((route) => !documentedRoutes().includes(route)), "rotas de outro cliente que o catálogo não tem").toEqual([]);
  expect(otherClientRoutes.filter((route) => declaredRoutes.includes(route)), "rotas que o web passou a chamar").toEqual([]);
});

// --- Cada função declarada chama a rota que declara ---------------------------------------------------------------

const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

// Resposta que serve a qualquer função: sem itens nem cursor, a agenda para na primeira página.
const ANY_RESPONSE = {
  items: [],
  files: [],
  backups: [],
  text: "",
  path: "",
  taskId: "ID",
  artifactId: "ID",
  recurrenceId: "ID",
  requestId: "ID",
  requests: [],
};

beforeEach(() => {
  net.authedFetch.mockReset();
  net.authedFetch.mockResolvedValue(ANY_RESPONSE);
});

// O corpo não entra nesta conferência, só a rota: a função recebe um objeto vazio do tipo certo.
const anyBody = <T>(): T => ({}) as T;

interface Case {
  name: string;
  route: string;
  call: () => Promise<unknown>;
}

/** Um caso por função declarada. O tipo de `calls` exige uma chamada para cada chave de `routes`. */
function casesOf<R extends Record<string, string>>(
  area: string,
  routes: R,
  calls: Record<keyof R, () => Promise<unknown>>,
): Case[] {
  return (Object.keys(routes) as (keyof R & string)[]).map((fn) => ({
    name: `${area}.${fn}`,
    route: routes[fn],
    call: calls[fn],
  }));
}

const cases: Case[] = [
  ...casesOf("tarefas", tasksRoutes, {
    listAgenda: () => listAgenda({ from: "2026-09-14T00:00:00-03:00", to: "2026-09-15T00:00:00-03:00" }),
    listTrackedTasks: () => listTrackedTasks(),
    createTask: () => createTask(anyBody(), { idempotencyKey: "k" }),
    getTask: () => getTask("ID"),
    updateTask: () => updateTask("ID", anyBody()),
    deleteTask: () => deleteTask("ID"),
    suggestTags: () => suggestTags("a"),
  }),
  ...casesOf("conexões", connectionsRoutes, {
    listConnections: () => listConnections(),
    searchConnectionToolkits: () => searchConnectionToolkits("gmail"),
    getConnectionToolkitDetail: () => getConnectionToolkitDetail("ID"),
    refreshConnectionToolkitGuide: () => refreshConnectionToolkitGuide("ID"),
    startConnection: () => startConnection("gmail", "https://app.example/u/conexoes"),
    connectWithKey: () => connectWithKey("exa", { generic_api_key: "x" }),
    deleteConnection: () => deleteConnection("ID"),
  }),
  ...casesOf("computador", computerRoutes, {
    getComputerScreenState: () => getComputerScreenState(),
  }),
  ...casesOf("locais", placesRoutes, {
    searchPlaces: () => searchPlaces("av paulista"),
  }),
  ...casesOf("projetos", projectsRoutes, {
    listProjects: () => listProjects(),
    createProject: () => createProject({ name: "braid" }),
    getProject: () => getProject("ID", { taskLimit: 10, artifactLimit: 10 }),
    updateProjectDescription: () => updateProjectDescription("ID", "a"),
    getProjectMarkCatalog: () => getProjectMarkCatalog(),
  }),
  ...casesOf("artefatos", artifactsRoutes, {
    listArtifacts: () => listArtifacts(),
    getArtifact: () => getArtifact("ID"),
    createArtifact: () => createArtifact(anyBody(), { idempotencyKey: "k" }),
    editArtifact: () => editArtifact("ID", anyBody()),
    setArtifactBookmark: () => setArtifactBookmark("ID", true),
    deleteArtifact: () => deleteArtifact("ID"),
  }),
  ...casesOf("séries", recurrencesRoutes, {
    listRecurrences: () => listRecurrences(),
    getRecurrence: () => getRecurrence("ID"),
    createRecurrence: () => createRecurrence(anyBody(), { idempotencyKey: "k" }),
    editRecurrence: () => editRecurrence("ID", anyBody()),
    deleteRecurrence: () => deleteRecurrence("ID"),
  }),
  ...casesOf("pedidos", requestsRoutes, {
    startRequest: () => startRequest(anyBody()),
    startEditRequest: () => startEditRequest(anyBody()),
    sendModelMessage: () => sendModelMessage(anyBody()),
    getModelOptions: () => getModelOptions(),
    getClaudeCommands: () => getClaudeCommands(),
    getChatCommands: () => getChatCommands(),
    startVoiceRequest: () => startVoiceRequest(anyBody()),
    getRequest: () => getRequest("ID"),
    listRequests: () => listRequests(),
    cancelRequest: () => cancelRequest("ID"),
    setConversationReview: () => setConversationReview("ID", "bookmarked"),
  }),
  ...casesOf("tarefas agendadas", scheduledTasksRoutes, {
    listScheduledTasks: () => listScheduledTasks(),
    createScheduledTask: () => createScheduledTask(anyBody(), { idempotencyKey: "k" }),
    getScheduledTask: () => getScheduledTask("ID"),
    updateScheduledTask: () => updateScheduledTask("ID", anyBody()),
    deleteScheduledTask: () => deleteScheduledTask("ID"),
    activateScheduledTask: () => activateScheduledTask("ID"),
    runScheduledTask: () => runScheduledTask("ID", { idempotencyKey: "k" }),
  }),
  ...casesOf("transcrição", transcriptionRoutes, {
    requestTranscription: () => requestTranscription("https://youtu.be/dQw4w9WgXcQ"),
  }),
  ...casesOf("execuções de agente", agentRunsRoutes, {
    listAgentRuns: () => listAgentRuns(),
    createAgentRun: () => createAgentRun({ prompt: "a" }, { idempotencyKey: "k" }),
    getAgentRun: () => getAgentRun("ID"),
    cancelAgentRun: () => cancelAgentRun("ID"),
    setAgentRunSituation: () => setAgentRunSituation("ID", "reviewed"),
    listAgentRunUpdates: () => listAgentRunUpdates("ID", 0),
    getAgentRunDeploy: () => getAgentRunDeploy("ID"),
    getAgentRunDeployStepLog: () => getAgentRunDeployStepLog("ID", "ID", 0),
  }),
  ...casesOf("threads", threadsRoutes, {
    listThreads: () => listThreads(),
    getThread: () => getThread("ID"),
    setThreadSituation: () => setThreadSituation("ID", "finished"),
  }),
  ...casesOf("arquivos do agente", agentFilesRoutes, {
    listAgentFiles: () => listAgentFiles(),
    readAgentFileText: () => readAgentFileText("skills/a.md"),
    listAgentFileBackups: () => listAgentFileBackups("skills/a.md"),
    restoreAgentFileBackup: () => restoreAgentFileBackup("skills/a.md", "ID"),
    requestAgentFileEdit: () => requestAgentFileEdit(anyBody()),
  }),
  ...casesOf("vault", vaultRoutes, {
    listVaultKeys: () => listVaultKeys(),
    saveVaultKey: () => saveVaultKey("ID", "sk-test-12345678"),
    deleteVaultKey: () => deleteVaultKey("ID"),
  }),
  ...casesOf("repositórios do agente", externalRepositoriesRoutes, {
    listChosenRepositories: () => listChosenRepositories(),
    chooseRepository: () => chooseRepository("ID/ID"),
    removeRepository: () => removeRepository("ID/ID"),
  }),
  ...casesOf("provedores", providersRoutes, {
    listProviders: () => listProviders(),
    createCustomProvider: () => createCustomProvider(anyBody()),
    updateCustomProvider: () => updateCustomProvider("ID", anyBody()),
    removeCustomProvider: () => removeCustomProvider("ID"),
    getFreeUsage: () => getFreeUsage(),
    getDefaultModel: () => getDefaultModel(),
    setDefaultModel: () => setDefaultModel({ provider: "groq", model: "ID", effort: "low" }),
    getRouterModel: () => getRouterModel(),
    setRouterModel: () => setRouterModel({ provider: "openrouter", model: "ID" }),
    clearRouterModel: () => clearRouterModel(),
  }),
  ...casesOf("agentes da pessoa", personAgentsRoutes, {
    listPersonAgents: () => listPersonAgents(),
    createPersonAgent: () => createPersonAgent(anyBody()),
    updatePersonAgent: () => updatePersonAgent("ID", anyBody()),
    removePersonAgent: () => removePersonAgent("ID"),
  }),
  ...casesOf("skills da pessoa", personSkillsRoutes, {
    listAvailableSkills: () => listAvailableSkills("dono/repo"),
    installPersonSkill: () => installPersonSkill(anyBody()),
    createPersonSkill: () => createPersonSkill(anyBody()),
    updatePersonSkill: () => updatePersonSkill("ID", anyBody()),
    removePersonSkill: () => removePersonSkill("ID"),
    readSkillFiles: () => readSkillFiles("ID"),
    readRoleFiles: () => readRoleFiles("ID" as never),
  }),
  ...casesOf("permissões de escrita", externalPermissionsRoutes, {
    listExternalPermissions: () => listExternalPermissions(),
    removeExternalPermission: () => removeExternalPermission({ service: "ID", operation: "ID", target: "ID/ID" }),
  }),
  ...casesOf("pedidos de aprovação", externalWritesRoutes, {
    listExternalWrites: () => listExternalWrites({ runId: "ID" }),
    approveExternalWrite: () => approveExternalWrite("ID"),
    rejectExternalWrite: () => rejectExternalWrite("ID"),
    allowExternalWrite: () => allowExternalWrite("ID"),
  }),
  ...casesOf("modelos do Ollama", ollamaModelsRoutes, {
    searchOllamaModels: () => searchOllamaModels("qwen"),
    listOllamaTags: () => listOllamaTags("qwen3"),
  }),
  ...casesOf("computadores da pessoa", machinesRoutes, {
    listMachines: () => listMachines(),
    requestMachineModel: () => requestMachineModel("ID", "ID", "download"),
    removeMachine: () => removeMachine("ID"),
    listMachineFolders: () => listMachineFolders("ID", "projetos"),
    openMachineFolder: () => openMachineFolder("ID", anyBody()),
  }),
];

test.each(cases)("$name chama $route, e só essa rota", async ({ route, call }) => {
  await call();
  const sent = (net.authedFetch.mock.calls as [string, RequestInit | undefined][]).map(
    ([url, init]) => `${init?.method ?? "GET"} ${url.split("?")[0]}`,
  );
  expect(sent).toEqual([concrete(route)]);
});

// O stream não passa por `authedFetch`: o navegador o abre com `EventSource`, que só precisa do endereço. A rota
// declarada é conferida contra o endereço que o cliente monta.
test("o endereço do stream é o da rota declarada, com o cursor em ?after=", () => {
  expect(agentRunStreamUrl("ID", 0)).toBe(`${concrete(agentRunStreamRoute).split(" ")[1]}`);
  expect(agentRunStreamUrl("ID", 7)).toBe(`${concrete(agentRunStreamRoute).split(" ")[1]}?after=7`);
  expect(agentRunStreamRoute.split(" ")[0]).toBe("GET");
  expect(agentRunStreamUrl("a/b", 0)).toBe("/api/agent-runs/a%2Fb/stream");
});
