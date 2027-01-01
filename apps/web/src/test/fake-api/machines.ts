import {
  type MachineCatalogModelDto, type MachineDto, type MachineFoldersDto, type MachineFoldersInput, type MachineModelDto, type MachineRequestAction,
  type MachineRequestResult, type MachinesDto, type MachineTurnAccepted, type MachineTurnInput, ollamaModelRef, type OpenedMachineFolderDto,
  type OpenMachineFolderInput, type RequestDto,
} from "@repo/contracts";
import {
  machineFoldersInputSchema, machineFoldersSchema, machineModelRequestSchema, machineRequestResultSchema, machinesSchema, machineTurnAcceptedSchema,
  machineTurnInputSchema, openedMachineFolderSchema, openMachineFolderInputSchema,
} from "@repo/contracts/schemas";
import type { FakeArea, FakeStore } from ".";
import { FAKE_PERSONAL_PROJECT, fakeProjectById } from "./projects";

/** Área dos computadores da pessoa (`/api/ai/machines`, ticket #526): a lista e a remoção; o relato é do computador. */

const STATE = "machines";

/** Um computador ligado, com o Claude pronto, como a API o entrega. */
export function machineFixture(overrides: Partial<MachineDto> = {}): MachineDto {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    name: "mesa-linux",
    os: "linux",
    appVersion: "0.4.2",
    online: true,
    lastSeenAt: "2026-12-24T12:00:00.000Z",
    programs: [{ program: "claude", state: "ready", version: "2.1.88" }],
    models: [],
    ...overrides,
  };
}

/** Um modelo ainda a baixar, como o app o relata e a API o devolve, sem pedido de longe. */
export function machineModelFixture(overrides: Partial<MachineModelDto> = {}): MachineModelDto {
  return {
    id: "bonsai-2-9b",
    name: "Bonsai 2 9B",
    company: "PrismML",
    companyId: "prismml",
    bytes: 2_600_000_000,
    fit: "good",
    state: "available",
    downloadedBytes: null,
    failure: null,
    description: null,
    ramGb: 8,
    request: null,
    ...overrides,
  };
}

/** O catálogo do app como a API o entrega: o que a tela lista antes de existir computador. */
export const MACHINE_CATALOG_FIXTURE: MachineCatalogModelDto[] = [
  { id: "bonsai-2-9b", name: "Bonsai 2 9B", company: "PrismML", companyId: "prism-ml", description: "Conversa e tarefas gerais.", bytes: 2_556_640_128, ramGb: 8 },
  { id: "bonsai-2-4b", name: "Bonsai 2 4B", company: "PrismML", companyId: "prism-ml", description: "O mais leve da lista.", bytes: 1_212_103_520, ramGb: 8 },
];

/** O disco de um computador falso: cada pasta pelo caminho relativo à pasta pessoal, e se ela é um repositório git. */
export type FakeDisk = Record<string, { repository?: boolean; projectId?: string }>;

export function machinesArea(seed: readonly MachineDto[] = [], disk: FakeDisk = {}): FakeArea {
  const folders = structuredClone(disk);
  const known = (path: string) => path === "" || Object.hasOwn(folders, path);
  /** O relogio do pedido: os testes o fixam. */
  const requestedAt = "2026-12-24T12:00:00.000Z";
  const read = (store: FakeStore): MachineDto[] => {
    const table = store.table<{ id: string; machines: MachineDto[] }>(STATE);
    let state = table.get(STATE);
    if (!state) {
      state = { id: STATE, machines: structuredClone([...seed]) };
      table.set(STATE, state);
    }
    return state.machines;
  };
  const write = (store: FakeStore, machines: MachineDto[]) => {
    const state = store.table<{ id: string; machines: MachineDto[] }>(STATE).get(STATE);
    if (state) state.machines = machines;
  };
  return {
    name: "computadores",
    routes: [
      {
        method: "GET", path: "/api/ai/machines", output: machinesSchema,
        handle: (_request, store) => ({ status: 200, body: { machines: read(store), catalog: MACHINE_CATALOG_FIXTURE } satisfies MachinesDto }),
      },
      {
        // O corpo passa pelo mesmo esquema que a API usa, e a regra do pedido e a do dominio: so o que o computador relatou.
        method: "PUT", path: "/api/ai/machines/:machineId/models/:modelId/request", input: machineModelRequestSchema, output: machineRequestResultSchema,
        handle: (request, store) => {
          const machines = read(store);
          const machine = machines.find((entry) => entry.id === request.params.machineId);
          if (!machine) return { status: 404 };
          const action = (request.body as { action: MachineRequestAction }).action;
          const id = request.params.modelId ?? "";
          // Um achado na busca do Ollama entra na lista ao ser pedido, sem que o computador o tenha medido.
          if (action === "download" && ollamaModelRef(id) && !machine.models.some((entry) => entry.id === id)) {
            const { name, tag } = ollamaModelRef(id)!;
            machine.models.push(machineModelFixture({ id, name: `${name} ${tag}`, company: "Ollama", companyId: "ollama", bytes: 5_200_000_000, ramGb: 12, fit: null }));
          }
          const model = machine.models.find((entry) => entry.id === id);
          if (!model) return { status: 404, code: "model_not_on_machine" };
          if (action === "download" && model.state === "available" && model.fit === "no") return { status: 409, code: "model_does_not_fit" };
          const next = Math.max(0, ...machine.models.map((entry) => entry.request?.id ?? 0)) + 1;
          if (!model.request || model.request.action !== action) model.request = { id: next, action, requestedAt };
          return { status: 200, body: { machine: structuredClone(machine) } satisfies MachineRequestResult };
        },
      },
      {
        // A mensagem a um modelo pronto de um computador ligado (ADR 0093): a API falsa abre a conversa `local` com o turno aberto, como a
        // real; o teste a avança com `advanceRequest`. As recusas são as da API (404, 409 com o `code`).
        method: "POST", path: "/api/ai/machines/:machineId/turns", input: machineTurnInputSchema, output: machineTurnAcceptedSchema,
        handle: (request, store) => {
          const input = request.body as MachineTurnInput;
          const machine = read(store).find((entry) => entry.id === request.params.machineId);
          if (!machine) return { status: 404 };
          if (!machine.online) return { status: 409, code: "machine_offline" };
          const model = machine.models.find((entry) => entry.id === input.modelId);
          if (model?.state !== "ready") return { status: 409, code: "model_not_ready" };
          const conversations = store.table<RequestDto>("requests");
          const existing = input.sessionId ? conversations.get(input.sessionId) : undefined;
          if (existing && existing.localMachine?.id !== machine.id) return { status: 409, code: "conversation_elsewhere" };
          const id = input.sessionId ?? input.id;
          const turn = {
            id: input.id, route: "local" as const, status: "running" as const, text: input.message, createdAt: requestedAt, steps: [], entities: [],
          };
          const base = existing ?? ({
            id, kind: "chat", route: "local", status: "running", title: input.message.slice(0, 60), project: FAKE_PERSONAL_PROJECT,
            createdAt: requestedAt, updatedAt: requestedAt, steps: [], entities: [], turns: [],
            local: { program: "local-model", model: model.name },
            localMachine: { id: machine.id, name: machine.name, online: machine.online },
          } as unknown as RequestDto);
          conversations.set(id, { ...base, status: "running", turnId: input.id, turns: [...(base.turns ?? []), turn] } as RequestDto);
          return { status: 200, body: { requestId: id, turnId: input.id, created: !existing } satisfies MachineTurnAccepted };
        },
      },
      {
        // As pastas do computador (ADR 0102): a API falsa faz também o papel do app que as lê.
        method: "POST", path: "/api/ai/machines/:machineId/folders", input: machineFoldersInputSchema, output: machineFoldersSchema,
        handle: (request, store) => {
          const { path } = request.body as MachineFoldersInput;
          const machine = read(store).find((entry) => entry.id === request.params.machineId);
          if (!machine) return { status: 404 };
          if (!machine.online) return { status: 409, code: "machine_offline" };
          if (!known(path)) return { status: 409, code: "folder_not_found" };
          const projectOf = (target: string) => fakeProjectById(store, folders[target]?.projectId ?? "") ?? null;
          const prefix = path ? `${path}/` : "";
          const inside = Object.keys(folders).filter((entry) => entry.startsWith(prefix) && !entry.slice(prefix.length).includes("/"));
          return {
            status: 200,
            body: {
              path, repository: folders[path]?.repository ?? false, project: projectOf(path), truncated: false,
              folders: inside.map((entry) => ({
                name: entry.slice(prefix.length), repository: folders[entry]?.repository ?? false, project: projectOf(entry),
              })),
            } satisfies MachineFoldersDto,
          };
        },
      },
      {
        method: "POST", path: "/api/ai/machines/:machineId/folders/open", input: openMachineFolderInputSchema, output: openedMachineFolderSchema,
        handle: (request, store) => {
          const { path, projectId, replace } = request.body as OpenMachineFolderInput;
          const machine = read(store).find((entry) => entry.id === request.params.machineId);
          if (!machine) return { status: 404 };
          if (!machine.online) return { status: 409, code: "machine_offline" };
          const folder = folders[path];
          if (!folder) return { status: 409, code: "folder_not_found" };
          const project = fakeProjectById(store, projectId);
          if (!project) return { status: 404 };
          const other = Object.entries(folders).find(([entry, value]) => entry !== path && value.projectId === project.id);
          if (other && !replace) return { status: 409, code: "project_has_folder" };
          if (other) other[1].projectId = undefined;
          folder.projectId = project.id;
          return { status: 200, body: { project } satisfies OpenedMachineFolderDto };
        },
      },
      {
        method: "DELETE", path: "/api/ai/machines/:machineId",
        handle: (request, store) => {
          const machines = read(store);
          if (!machines.some((machine) => machine.id === request.params.machineId)) return { status: 404 };
          write(store, machines.filter((machine) => machine.id !== request.params.machineId));
          return { status: 204 };
        },
      },
    ],
  };
}
