/**
 * A ordem do processo e parte do contrato operacional (spec #92).
 *
 * No startup: iniciar watchers e reconciliadores e deixar o servidor pronto. No
 * shutdown, a ordem inversa: parar os watchers e fechar o servidor e o banco. A API
 * nao roda trabalho de IA nem varreduras: quem o faz e o apps/worker (ADR 0038).
 */
export interface RuntimeResources {
  agentFiles: { start(): Promise<void>; stop(): void };
  fastify: { ready(): unknown; close(): Promise<void> };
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
        // Para os watchers da pasta de agentes.
        resources.agentFiles.stop();
      } finally {
        try {
          await resources.fastify.close();
        } finally {
          await resources.database.close();
        }
      }
    })();
    return closing;
  };

  return {
    async start(): Promise<void> {
      await resources.agentFiles.start();
      await resources.fastify.ready();
    },
    close,
  };
}
