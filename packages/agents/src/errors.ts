/** O worker perdeu o lease do job (expirou e outro o pegou, ou o job foi cancelado): nada mais que ele grave vale. */
export class LeaseLostError extends Error {
  constructor(jobId: string) {
    super(`Job ${jobId} lease lost: another worker holds it, it expired or it was cancelled`);
    this.name = "LeaseLostError";
  }
}

/** A execucao foi cancelada (pedido do usuario): o job fecha como cancelado, sem nova tentativa. */
export class RunCancelledError extends Error {
  constructor(message = "Run cancelled") {
    super(message);
    this.name = "RunCancelledError";
  }
}

/** A execucao falhou. `retryable` diz se uma nova tentativa (que retoma a transcricao) pode dar certo. */
export class RunFailedError extends Error {
  constructor(message: string, readonly retryable = true) {
    super(message);
    this.name = "RunFailedError";
  }
}

/** O worker esta desligando: a execucao para sem gravar o fim; o lease vence e outro worker a retoma. */
export class WorkerShutdownError extends Error {
  constructor() {
    super("Worker shutting down");
    this.name = "WorkerShutdownError";
  }
}
