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
 *   (baixando, pronto, parado, apagado, ou com a `failure` que o recusou);
 * - pedir baixar e parar em seguida troca o desejo pelo ultimo, com numero novo, e um relato velho (numero menor) nao o resolve;
 * - sem o app lendo por `MACHINE_REQUEST_VALID_SECONDS`, o pedido vence: nem se entrega, nem se mostra.
 */
import {
  MAX_MACHINE_MODELS, MAX_MACHINES, type MachineDto, type MachineModelDto, type MachineModelReport, type MachineModelSpec, type MachineReport,
  type MachineRequestAction, type MachineRequestToFulfil, machineOnline, recommendedRamGb, requestValid, MACHINE_REQUEST_VALID_SECONDS,
} from "@repo/contracts";
import { localModelDescription } from "@repo/contracts/local-models";
import { MachineError, MachineNotFoundError } from "../errors/machine.errors";
import type { MachineStore, RequestDecision, StoredMachine, StoredMachineWithRequests, StoredRequest } from "../ports/machine-store";

const valid = (request: StoredRequest, now: Date) => requestValid(request.requestedAt, now);

/** O modelo que se pediu para baixar e que o computador ainda nao leu: a tela ja o mostra, sem dizer se cabe. */
const askedModel = ({ id, name, company, companyId, bytes }: MachineModelSpec): Omit<MachineModelReport, "fit"> & { fit: null } => ({
  id, name, company, companyId, bytes, fit: null, state: "available", downloadedBytes: null, failure: null,
});

const view = ({ lastSeenAt, requests, models, ...machine }: StoredMachineWithRequests, now: Date): MachineDto => {
  const live = new Map(requests.filter((request) => valid(request, now)).map((request) => [request.modelId, request]));
  const told = new Set(models.map((model) => model.id));
  const asked = [...live.values()].flatMap(({ model, modelId }) => (model && !told.has(modelId) ? [askedModel(model)] : []));
  return {
    ...machine,
    models: [...models, ...asked].slice(0, MAX_MACHINE_MODELS).map((model): MachineModelDto => {
      const request = live.get(model.id);
      return {
        ...model,
        description: localModelDescription(model.id),
        ramGb: recommendedRamGb(model.bytes),
        request: request ? { id: request.id, action: request.action, requestedAt: request.requestedAt.toISOString() } : null,
      };
    }),
    online: machineOnline(lastSeenAt, now),
    lastSeenAt: lastSeenAt.toISOString(),
  };
};

const toFulfil = ({ id, modelId, action, model }: StoredRequest): MachineRequestToFulfil => ({ id, modelId, action, model });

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

/** Quantos modelos a maquina tem na lista: os que relatou e os que ainda espera para baixar. */
const listed = ({ models, requests }: StoredMachineWithRequests, now: Date): number =>
  new Set([...models.map((model) => model.id), ...requests.flatMap((request) => (request.model && valid(request, now) ? [request.modelId] : []))]).size;

/**
 * Se o pedido grava um desejo novo, ja esta valendo ou nao tem o que fazer, contra o ultimo relato da maquina e o desejo pendente
 * (um vencido nao conta). So baixar o que ainda nao baixa, parar o que baixa (ou o que se pediu para baixar e o app pode ja ter lido) e
 * apagar o que a maquina tem.
 */
function decide(model: MachineModelReport | undefined, action: MachineRequestAction, spec: MachineModelSpec | null, pending: StoredRequest | null): RequestDecision {
  if (pending?.action === action) return { kind: "keep" };
  const write: RequestDecision = { kind: "write", action, model: action === "download" ? spec : null };
  if (action === "stop") return pending?.action === "download" || model?.state === "downloading" ? write : { kind: "keep" };
  if (action === "delete") return write;
  if (model?.state === "ready" || model?.state === "downloading") return pending ? write : { kind: "keep" };
  if (model?.fit === "no") throw new MachineError("model_does_not_fit");
  return write;
}

/**
 * A pessoa pede, de longe, que a maquina baixe um modelo, pare o download ou apague o arquivo. Para baixar, `spec` diz qual arquivo;
 * sem ele, so vale o modelo que a propria maquina relatou, porque ela sabe onde ele esta. Parar e apagar valem no que ela relatou ou
 * no que ja se pediu para baixar. O resto e `model_not_on_machine`. Baixar o que ela mediu e nao cabe e recusado
 * (`model_does_not_fit`). Repetir o mesmo pedido devolve o mesmo, sem numero novo.
 */
export async function requestMachineModel(
  store: MachineStore, userId: string, machineId: string, modelId: string, action: MachineRequestAction, spec: MachineModelSpec | null, now: Date,
): Promise<MachineDto> {
  const outcome = await store.request(userId, machineId, modelId, now, (machine, stored) => {
    const model = machine.models.find((entry) => entry.id === modelId);
    const pending = stored && valid(stored, now) ? stored : null;
    if (!model && (action === "download" ? !spec : !pending)) throw new MachineError("model_not_on_machine");
    // O relato leva um numero limitado de modelos: um novo alem dele faria a maquina inteira ser recusada.
    if (!model && !pending && listed(machine, now) >= MAX_MACHINE_MODELS) throw new MachineError("model_limit_reached");
    return decide(model, action, spec, pending);
  });
  if (!outcome.found) throw new MachineNotFoundError();
  return view(outcome.machine, now);
}
