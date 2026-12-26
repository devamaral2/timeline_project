import type { CreatePersonAgentInput, PersonAgentDto, PersonAgentsDto, RouterModelDto } from "@repo/contracts";
import {
  createPersonAgentInputSchema, personAgentSchema, personAgentsSchema, routerModelSchema, routerModelSelectionSchema,
  updatePersonAgentInputSchema,
} from "@repo/contracts/schemas";
import type { FakeArea, FakeStore } from ".";

/** Área dos agentes da pessoa (`/api/ai/agents`) e do modelo do Roteador (`/api/ai/router-model`). */

const STATE = "personAgents";

/** Os prontos como a API os entrega na primeira leitura, sem modelo próprio. */
export function personAgentsFixture(overrides: Partial<PersonAgentsDto> = {}): PersonAgentsDto {
  const agent = (
    id: string, kind: PersonAgentDto["kind"], origin: PersonAgentDto["origin"], name: string, icon: PersonAgentDto["icon"],
    when: string, access: PersonAgentDto["access"],
  ): PersonAgentDto => ({ id, kind, origin, name, icon, when, how: "", access, features: null, programs: null, model: null });
  return {
    router: { model: null, status: "app", providers: ["openrouter"] },
    agents: [
      agent("ag-programmer", "receiver", "programmer", "Programador", "code", "Escrever, corrigir e explicar código", "coder"),
      agent("ag-researcher", "receiver", "researcher", "Pesquisador", "search", "Buscar e comparar na internet", "researcher"),
      agent("ag-reviewer", "receiver", "reviewer", "Revisor", "glasses", "Conferir um trabalho pronto", "organizador"),
      agent("ag-checker", "checker", "checker", "Verificador", "shield", "Confere o que vem da internet", null),
      agent("ag-helper", "helper", "helper", "Subagente", "bot", "Ajuda os outros agentes", null),
    ],
    removed: [],
    examples: [],
    ...overrides,
  };
}

/** O que o servidor guarda agora, para o teste conferir. */
export function storedPersonAgents(store: FakeStore, seed: PersonAgentsDto): PersonAgentsDto {
  const table = store.table<PersonAgentsDto & { id: string }>(STATE);
  let state = table.get(STATE);
  if (!state) {
    state = { id: STATE, ...structuredClone(seed) };
    table.set(STATE, state);
  }
  return state;
}

/** Como o domínio grava: o pronto removido volta com o tipo dele, e o agente que recebe entra depois do último que recebe. */
function create(store: FakeStore, state: PersonAgentsDto, input: CreatePersonAgentInput): PersonAgentDto {
  const removed = state.removed.find((entry) => entry.origin === input.origin);
  const kind = removed?.kind ?? "receiver";
  const agent: PersonAgentDto = {
    id: store.nextId("ag"), kind, origin: removed?.origin ?? null, name: input.name.trim(), icon: input.icon,
    when: kind === "receiver" ? (input.when?.trim() ?? "") : (removed?.when ?? ""),
    how: kind === "checker" ? "" : (input.how?.trim() ?? ""),
    access: kind === "receiver" ? (input.access ?? "organizador") : null,
    features: input.features ?? null,
    programs: input.programs ?? null,
    model: input.model ?? null,
  };
  const behind = state.agents.findIndex((entry) => entry.kind !== "receiver");
  state.agents.splice(kind === "receiver" && behind >= 0 ? behind : state.agents.length, 0, agent);
  state.removed = state.removed.filter((entry) => entry !== removed);
  return agent;
}

export function personAgentsArea(seed: PersonAgentsDto = personAgentsFixture()): FakeArea {
  const read = (store: FakeStore) => storedPersonAgents(store, seed);
  const router = (store: FakeStore, model: RouterModelDto["model"]) => {
    const state = read(store);
    state.router = { ...state.router, model, status: model ? "ready" : "app" };
    return { status: 200, body: state.router };
  };
  return {
    name: "agentes",
    routes: [
      {
        method: "GET", path: "/api/ai/agents", output: personAgentsSchema,
        handle: (_request, store) => {
          const { router: model, agents, removed, examples } = read(store);
          const taken = new Set(agents.map((agent) => agent.name));
          return { status: 200, body: { router: model, agents, removed, examples: examples.filter((entry) => !taken.has(entry.name)) } };
        },
      },
      {
        method: "PATCH", path: "/api/ai/agents/:agentId", input: updatePersonAgentInputSchema, output: personAgentSchema,
        handle: (request, store) => {
          const agent = read(store).agents.find((entry) => entry.id === request.params.agentId);
          if (!agent) return { status: 404 };
          Object.assign(agent, request.body);
          return { status: 200, body: agent };
        },
      },
      {
        method: "POST", path: "/api/ai/agents", input: createPersonAgentInputSchema, output: personAgentSchema,
        handle: (request, store) => ({ status: 201, body: create(store, read(store), request.body as CreatePersonAgentInput) }),
      },
      {
        method: "DELETE", path: "/api/ai/agents/:agentId",
        handle: (request, store) => {
          const state = read(store);
          const agent = state.agents.find((entry) => entry.id === request.params.agentId);
          if (!agent) return { status: 404 };
          state.agents = state.agents.filter((entry) => entry !== agent);
          const { origin, kind, name, icon, when, how, access } = agent;
          if (origin) state.removed = [...state.removed, { origin, kind, name, icon, when, how, access }];
          return { status: 204 };
        },
      },
      { method: "PUT", path: "/api/ai/router-model", input: routerModelSelectionSchema, output: routerModelSchema, handle: (request, store) => router(store, request.body as RouterModelDto["model"]) },
      { method: "DELETE", path: "/api/ai/router-model", output: routerModelSchema, handle: (_request, store) => router(store, null) },
    ],
  };
}
