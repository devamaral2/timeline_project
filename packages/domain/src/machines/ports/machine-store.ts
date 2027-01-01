import type { MachineModelReport, MachineModelSpec, MachineReport, MachineRequestAction } from "@repo/contracts";

/** Uma maquina como o banco a guarda: o relato (sem o `handledRequestId`, que so serve para resolver pedidos) e o ultimo sinal. */
export interface StoredMachine extends Omit<MachineReport, "models" | "handledRequestId" | "linkedProjectIds"> {
  id: string;
  models: MachineModelReport[];
  lastSeenAt: Date;
}

/** Um pedido de longe que ainda espera o app: o desejo gravado de uma pessoa para um modelo da maquina dela. */
export interface StoredRequest {
  id: number;
  modelId: string;
  action: MachineRequestAction;
  /** O que baixar: so no `download`. */
  model: MachineModelSpec | null;
  requestedAt: Date;
}

/** Uma maquina com os pedidos pendentes dela, os vencidos tambem: quem decide o que ainda vale e o dominio. */
export interface StoredMachineWithRequests extends StoredMachine {
  requests: StoredRequest[];
}

/** O que o dominio decide, dentro da transacao do store, sobre um pedido de longe (uma recusa e uma excecao, que desfaz a transacao). */
export type RequestDecision = { kind: "write"; action: MachineRequestAction; model: MachineModelSpec | null } | { kind: "keep" };

/** O que o store devolve de um pedido de longe: a maquina como ficou, ou que ela nao e da pessoa. */
export type RequestOutcome = { found: false } | { found: true; machine: StoredMachineWithRequests };

/** As maquinas de cada pessoa no `app.db`. As regras sao do dominio; o store so le e grava. */
export interface MachineStore {
  /** As da pessoa, a que deu sinal por ultimo primeiro, cada uma com os pedidos pendentes (os vencidos tambem). */
  list(userId: string): Promise<StoredMachineWithRequests[]>;
  /** O computador passou a ter uma pasta do projeto (ADR 0103); repetir nao muda nada, e o relato seguinte do app vale mais. */
  linkProject(userId: string, machineId: string, projectId: string): Promise<void>;
  /**
   * Grava o relato: a mesma maquina so se atualiza (nao duplica); uma nova so entra se a pessoa tem menos de `max`. Na mesma
   * transacao: o contador de pedidos nunca fica atras de `handledRequestId` (uma maquina nova comeca nele); somem os pedidos ja
   * tratados (`id <= handledRequestId`) e os que venceram (feitos antes de `validFrom`). Devolve os pedidos que sobraram, do mais
   * antigo ao mais novo, ou `null` quando o limite recusou. Sem `linkedProjectIds`, ficam os que havia.
   */
  save(
    userId: string, machine: StoredMachine, handledRequestId: number, validFrom: Date, max: number, now: Date, linkedProjectIds?: readonly string[],
  ): Promise<StoredRequest[] | null>;
  /**
   * Um pedido de longe, numa transacao: le a maquina e o pedido pendente do modelo, chama `decide` (as regras do dominio) e, se
   * ele mandar gravar, troca a linha do modelo por uma com o proximo numero da maquina. `found: false` quando a pessoa nao tem a maquina.
   */
  request(
    userId: string, machineId: string, modelId: string, now: Date,
    decide: (machine: StoredMachineWithRequests, pending: StoredRequest | null) => RequestDecision,
  ): Promise<RequestOutcome>;
  /** Apaga a maquina da pessoa, com os pedidos dela; `false` quando ela nao tem essa. */
  remove(userId: string, id: string): Promise<boolean>;
}
