/**
 * Relatar, ler e remover as maquinas de uma pessoa, e o que se pede a elas de longe (spec #501 e #524, tickets #526 e #532). Ligada
 * ou desligada se calcula ao ler, de um tempo so (`MACHINE_OFFLINE_AFTER_SECONDS`): nao ha status guardado nem rotina que o feche.
 * O mesmo vale para o pedido de longe, que vence em `MACHINE_REQUEST_VALID_SECONDS` sem que nada o varra.
 *
 * Remover e esquecer: se o app daquela maquina segue aberto, o proximo sinal a poe de volta na lista (ADR 0090).
 *
 * O pedido de longe e um desejo gravado, um por modelo, e se resolve assim (ADR 0090):
 * - o app o le na resposta de cada relato e o recebe de novo ate confirmar;
 * - confirmar e mandar `handledRequestId`, o maior numero que ele tratou: o estado de cada modelo no mesmo relato e o resultado
 *   (baixando, pronto, parado, ou parado com a `failure` que o recusou);
 * - pedir baixar e parar em seguida troca o desejo pelo ultimo, com numero novo, e um relato velho (numero menor) nao o resolve;
 * - sem o app lendo por `MACHINE_REQUEST_VALID_SECONDS`, o pedido vence: nem se entrega, nem se mostra.
 */
import {
  MAX_MACHINES, type MachineDto, type MachineModelDto, type MachineReport, type MachineRequestAction,
  type MachineRequestToFulfil, machineOnline, requestValid, MACHINE_REQUEST_VALID_SECONDS,
} from "@repo/contracts";
import { MachineError, MachineNotFoundError } from "../errors/machine.errors";
import type { MachineStore, RequestDecision, StoredMachine, StoredMachineWithRequests, StoredRequest } from "../ports/machine-store";

const valid = (request: StoredRequest, now: Date) => requestValid(request.requestedAt, now);

const view = ({ lastSeenAt, requests, models, ...machine }: StoredMachineWithRequests, now: Date): MachineDto => {
  const live = new Map(requests.filter((request) => valid(request, now)).map((request) => [request.modelId, request]));
  return {
    ...machine,
    models: models.map((model): MachineModelDto => {
      const request = live.get(model.id);
      return { ...model, request: request ? { id: request.id, action: request.action, requestedAt: request.requestedAt.toISOString() } : null };
    }),
    online: machineOnline(lastSeenAt, now),
    lastSeenAt: lastSeenAt.toISOString(),
  };
};

const toFulfil = (request: StoredRequest): MachineRequestToFulfil => ({ id: request.id, modelId: request.modelId, action: request.action });

export async function listMachines(store: MachineStore, userId: string, now: Date): Promise<MachineDto[]> {
  return (await store.list(userId)).map((machine) => view(machine, now));
}

/** O que o relato devolve: a maquina como ficou e os pedidos de longe que o app ainda deve cumprir. */
export interface ReportedMachine {
  machine: MachineDto;
  requests: MachineRequestToFulfil[];
}

/**
 * O relato repetido atualiza a mesma linha, resolve os pedidos que o app confirmou e devolve os que ficaram.
 * `MachineError` quando a pessoa ja tem o maximo e esta maquina e nova.
 */
export async function reportMachine(store: MachineStore, userId: string, id: string, report: MachineReport, now: Date): Promise<ReportedMachine> {
  const { handledRequestId, linkedProjectIds, ...told } = report;
  const machine: StoredMachine = { id, ...told, lastSeenAt: now };
  const validFrom = new Date(now.getTime() - MACHINE_REQUEST_VALID_SECONDS * 1000);
  const kept = await store.save(userId, machine, handledRequestId, validFrom, MAX_MACHINES, now, linkedProjectIds);
  if (!kept) throw new MachineError("machine_limit_reached");
  const requests = kept.filter((request) => valid(request, now));
  return { machine: view({ ...machine, requests: kept }, now), requests: requests.map(toFulfil) };
}

/** `MachineNotFoundError` para a que nao e dela, exatamente como para a que nao existe. */
export async function removeMachine(store: MachineStore, userId: string, id: string): Promise<void> {
  if (!(await store.remove(userId, id))) throw new MachineNotFoundError();
}

/**
 * Se o pedido grava um desejo novo, ja esta valendo ou nao tem o que fazer, contra o ultimo relato da maquina e o desejo pendente
 * (um vencido nao conta). So baixar o que ainda nao baixa e parar o que baixa, ou o que se pediu para baixar e o app pode ja ter lido.
 */
function decide(model: StoredMachine["models"][number], action: MachineRequestAction, pending: StoredRequest | null): RequestDecision {
  if (action === "stop") {
    if (pending?.action === "stop") return { kind: "keep" };
    return pending?.action === "download" || model.state === "downloading" ? { kind: "write", action: "stop" } : { kind: "keep" };
  }
  if (model.state === "ready" || pending?.action === "download") return { kind: "keep" };
  if (model.state === "downloading") return pending ? { kind: "write", action: "download" } : { kind: "keep" };
  if (model.fit === "no") throw new MachineError("model_does_not_fit");
  return { kind: "write", action: "download" };
}

/**
 * A pessoa pede, de longe, que a maquina baixe um modelo ou pare o download. So vale o modelo que a maquina relatou (`MachineError`
 * `model_not_on_machine`) e baixar so se ele cabe (`model_does_not_fit`). Repetir o mesmo pedido devolve o mesmo, sem numero novo.
 */
export async function requestMachineModel(
  store: MachineStore, userId: string, machineId: string, modelId: string, action: MachineRequestAction, now: Date,
): Promise<MachineDto> {
  const outcome = await store.request(userId, machineId, modelId, now, (machine, pending) => {
    const model = machine.models.find((entry) => entry.id === modelId);
    if (!model) throw new MachineError("model_not_on_machine");
    return decide(model, action, pending && valid(pending, now) ? pending : null);
  });
  if (!outcome.found) throw new MachineNotFoundError();
  return view(outcome.machine, now);
}

