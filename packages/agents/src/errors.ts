/** O worker perdeu o lease do job (expirou e outro o pegou, ou o job foi cancelado): nada mais que ele grave vale. */
export class LeaseLostError extends Error {
  constructor(jobId: string) {
    super(`Job ${jobId} lease lost: another worker holds it, it expired or it was cancelled`);
    this.name = "LeaseLostError";
  }
}

/** A pergunta que o turno responde ja teve resposta (ou nao espera mais uma): nada e criado. */
export class QuestionAnsweredError extends Error {
  constructor(runId: string) {
    super(`The question of run ${runId} is not waiting for an answer`);
    this.name = "QuestionAnsweredError";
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

/** O worker esta desligando: a execucao para sem gravar o fim; o job volta a fila na hora (`jobs.release`) e outro worker a retoma. */
export class WorkerShutdownError extends Error {
  constructor() {
    super("Worker shutting down");
    this.name = "WorkerShutdownError";
  }
}

/**
 * A execucao nao pode seguir agora e nada falhou (o computador da pessoa espera vaga): o job volta a fila por `delayMs`, sem
 * ocupar lugar no worker e sem gastar tentativa nem interrupcao (`jobs.defer`). Na fila, ela pode ser cancelada na hora.
 */
export class RunDeferredError extends Error {
  constructor(readonly delayMs: number) {
    super("Run deferred");
    this.name = "RunDeferredError";
  }
}

/** A execucao tem um job aberto: quem a fecha ou muda o status e o worker que o conduz, com o fencing token. */
export class RunDrivenByJobError extends Error {
  constructor(runId: string) {
    super(`Run ${runId} is driven by a job; only its worker may settle it`);
    this.name = "RunDrivenByJobError";
  }
}

/** A conversa nao existe, ou e de outro usuario. */
export class ConversationNotFoundError extends Error {
  constructor(conversationId: string) {
    super(`Conversation ${conversationId} not found`);
    this.name = "ConversationNotFoundError";
  }
}

/** A thread nao existe, ou e de outro usuario: para quem pergunta, e a mesma coisa. */
export class ThreadNotFoundError extends Error {
  constructor(threadId: string) {
    super(`Thread ${threadId} not found`);
    this.name = "ThreadNotFoundError";
  }
}

/**
 * A pessoa ja usou todos os pedidos gratis (spec #436): nada e criado. Subir `FREE_REQUEST_LIMIT` libera quando o worker reinicia e grava a oferta nova.
 */
export class FreeLimitReachedError extends Error {
  constructor(readonly used: number, readonly limit: number) {
    super(`Free request limit reached: ${used} of ${limit}`);
    this.name = "FreeLimitReachedError";
  }
}
