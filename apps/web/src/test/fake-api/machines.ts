import type { MachineDto, MachinesDto } from "@repo/contracts";
import { machinesSchema } from "@repo/contracts/schemas";
import type { FakeArea, FakeStore } from ".";

/** Área dos computadores da pessoa (`/api/ai/machines`, ticket #526): a lista e a remoção; o relato é do app do computador. */

const STATE = "machines";

/** Um computador ligado, com o Claude pronto, como a API o entrega. */
export function machineFixture(overrides: Partial<MachineDto> = {}): MachineDto {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    name: "mesa-linux",
    system: "linux",
    appVersion: "0.4.2",
    online: true,
    lastSeenAt: "2026-12-24T12:00:00.000Z",
    programs: [{ program: "claude", state: "ready", version: "2.1.88" }],
    ...overrides,
  };
}

export function machinesArea(seed: readonly MachineDto[] = []): FakeArea {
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
        handle: (_request, store) => ({ status: 200, body: { machines: read(store) } satisfies MachinesDto }),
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
