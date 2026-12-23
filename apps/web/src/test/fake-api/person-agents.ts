import type { PersonAgentDto, PersonAgentsDto, RouterModelDto } from "@repo/contracts";
import { personAgentSchema, personAgentsSchema, routerModelSchema, routerModelSelectionSchema, updatePersonAgentInputSchema } from "@repo/contracts/schemas";
import type { FakeArea, FakeStore } from ".";

/** Área dos agentes da pessoa (`/api/ai/agents`) e do modelo do Roteador (`/api/ai/router-model`). */

const STATE = "personAgents";

/** Os prontos como a API os entrega na primeira leitura, sem modelo próprio. */
export function personAgentsFixture(overrides: Partial<PersonAgentsDto> = {}): PersonAgentsDto {
  const agent = (
    id: string, kind: PersonAgentDto["kind"], origin: PersonAgentDto["origin"], name: string, icon: PersonAgentDto["icon"],
    when: string, access: PersonAgentDto["access"],
  ): PersonAgentDto => ({ id, kind, origin, name, icon, when, how: "", access, model: null });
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
          return { status: 200, body: { router: model, agents, removed, examples } };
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
      { method: "PUT", path: "/api/ai/router-model", input: routerModelSelectionSchema, output: routerModelSchema, handle: (request, store) => router(store, request.body as RouterModelDto["model"]) },
      { method: "DELETE", path: "/api/ai/router-model", output: routerModelSchema, handle: (_request, store) => router(store, null) },
    ],
  };
}
