/**
 * Relatar, ler e remover as maquinas de uma pessoa (spec #501, ticket #526). Ligada ou desligada se calcula ao ler, de um
 * tempo so (`MACHINE_OFFLINE_AFTER_SECONDS`): nao ha status guardado nem rotina que o feche.
 *
 * Remover e esquecer: se o app daquela maquina segue aberto, o proximo sinal a poe de volta na lista (ADR 0090).
 */
import { MAX_MACHINES, type MachineDto, type MachineReport, machineOnline } from "@repo/contracts";
import { MachineError, MachineNotFoundError } from "../errors/machine.errors";
import type { MachineStore, StoredMachine } from "../ports/machine-store";

const view = ({ lastSeenAt, ...machine }: StoredMachine, now: Date): MachineDto => ({
  ...machine,
  online: machineOnline(lastSeenAt, now),
  lastSeenAt: lastSeenAt.toISOString(),
});

export async function listMachines(store: MachineStore, userId: string, now: Date): Promise<MachineDto[]> {
  return (await store.list(userId)).map((machine) => view(machine, now));
}

/** O relato repetido atualiza a mesma linha. `MachineError` quando a pessoa ja tem o maximo e esta maquina e nova. */
export async function reportMachine(store: MachineStore, userId: string, id: string, report: MachineReport, now: Date): Promise<MachineDto> {
  const machine: StoredMachine = { id, ...report, lastSeenAt: now };
  if (!(await store.save(userId, machine, MAX_MACHINES, now))) throw new MachineError("machine_limit_reached");
  return view(machine, now);
}

/** `MachineNotFoundError` para a que nao e dela, exatamente como para a que nao existe. */
export async function removeMachine(store: MachineStore, userId: string, id: string): Promise<void> {
  if (!(await store.remove(userId, id))) throw new MachineNotFoundError();
}
