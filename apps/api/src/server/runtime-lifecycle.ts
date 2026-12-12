/**
 * A ordem do processo e parte do contrato operacional (spec #92).
 *
 * No startup: registrar os handlers, iniciar watchers e reconciliadores, deixar
 * o servidor pronto e so entao comecar a pegar jobs e a varrer o ciclo de vida. No shutdown, a ordem
 * inversa: parar de aceitar trabalho e esperar o que ja roda antes de fechar o
 * servidor e o banco.
 */
export interface RuntimeResources {
  /** Registra os handlers da fila. Roda antes de o worker comecar a pegar jobs. */
  registerHandlers(): void;
  agentFiles: { start(): Promise<void>; stop(): void };
  fastify: { ready(): unknown; close(): Promise<void> };
  jobs: { start(): void; shutdown(): Promise<void> };
  /**
   * As varreduras do ciclo de vida que ainda rodam na API (turno do chat local sem sinal de vida, ADR 0032, e as
   * tarefas agendadas vencidas, ADR 0036; a do deploy, ADR 0031, roda na feature `reported-runs` do apps/worker): comecam com o polling e param primeiro.
   */
  sweepers: readonly { start(): void; stop(): Promise<void> }[];
  database: { close(): void | Promise<void> };
}

export interface RuntimeLifecycle {
  start(): Promise<void>;
  close(): Promise<void>;
}

/**
 * Um lifecycle explicito, sem hooks de framework: cada etapa aparece na ordem
 * em que o processo precisa dela, e o `close` e idempotente para que a falha de
 * um passo nao tente fechar duas vezes o banco.
 */
export function createRuntimeLifecycle(resources: RuntimeResources): RuntimeLifecycle {
  let closing: Promise<void> | undefined;

  const close = (): Promise<void> => {
    closing ??= (async () => {
      try {
        // Para as varreduras, esperando a que roda: ela escreve no banco.
        for (const sweeper of resources.sweepers) await sweeper.stop();
      } finally {
        try {
          // Para de aceitar trabalho, aborta o que roda e espera os jobs ativos.
          await resources.jobs.shutdown();
        } finally {
          try {
            // Para os watchers da pasta de agentes.
            resources.agentFiles.stop();
          } finally {
            try {
              await resources.fastify.close();
            } finally {
              await resources.database.close();
            }
          }
        }
      }
    })();
    return closing;
  };

  return {
    async start(): Promise<void> {
      resources.registerHandlers();
      await resources.agentFiles.start();
      await resources.fastify.ready();
      resources.jobs.start();
      for (const sweeper of resources.sweepers) sweeper.start();
    },
    close,
  };
}
