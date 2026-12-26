import { MACHINE_ERROR_MESSAGES, MACHINE_TURN_ERROR_MESSAGES, type MachineErrorCode, type MachineTurnErrorCode } from "@repo/contracts";

/**
 * Uma recusa do registro, com o `code` que as telas traduzem: a pessoa ja tem o maximo de maquinas e esta e nova
 * (`machine_limit_reached`), o modelo pedido nao esta no relato da maquina (`model_not_on_machine`) ou nao cabe nela
 * (`model_does_not_fit`).
 */
export class MachineError extends Error {
  constructor(readonly code: MachineErrorCode) {
    super(MACHINE_ERROR_MESSAGES[code]);
    this.name = "MachineError";
  }
}

/** A maquina que nao existe para quem pede: de outra pessoa ou ja removida. */
export class MachineNotFoundError extends Error {
  constructor() {
    super("Computador não encontrado.");
    this.name = "MachineNotFoundError";
  }
}

/**
 * Uma recusa do turno pedido de longe (ADR 0093), com o `code` que as telas traduzem: o computador esta desligado, o modelo nao esta
 * baixado nele, a conversa e de outro computador, ja ha um turno aberto, o id do envio ja serviu a outra mensagem, ou nao ha o que parar.
 */
export class MachineTurnError extends Error {
  constructor(readonly code: MachineTurnErrorCode) {
    super(MACHINE_TURN_ERROR_MESSAGES[code]);
    this.name = "MachineTurnError";
  }
}
