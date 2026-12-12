import type { LogSink } from "@repo/runtime";

/**
 * Uma peca do worker que comeca e para: o laco que pega os jobs dos agentes, uma varredura do dominio. Cada feature mora
 * numa pasta propria dentro do contexto dela e se oferece ao worker por esta forma, sem que o worker conheca o que ha
 * dentro (o ponto de registro).
 */
export interface WorkerFeature {
  readonly name: string;
  start(): void | Promise<void>;
  /** Para de aceitar trabalho e espera o que ja roda terminar: o banco so fecha depois. */
  stop(): Promise<void>;
}

/**
 * Um dos dois contextos do worker (`agents`: fluxos de IA sobre `packages/agents`; `domain`: jobs deterministicos do
 * produto sobre `packages/domain`). Os contextos nao se importam: so o `main.ts` os junta.
 */
export interface WorkerContext {
  readonly name: "agents" | "domain";
  readonly features: readonly WorkerFeature[];
}

export interface WorkerRuntimeOptions {
  contexts: readonly WorkerContext[];
  /** Os bancos abertos pelo processo; fecham depois de tudo parar. */
  databases: readonly { close(): void | Promise<void> }[];
  logger: LogSink;
}

export interface WorkerRuntime {
  start(): Promise<void>;
  /** Idempotente. Para na ordem inversa da subida, fecha os bancos e lanca o primeiro erro que viu. */
  close(): Promise<void>;
}

/**
 * O ciclo de vida do processo, como o da API: sobe os contextos na ordem dada e para na ordem inversa (o que subiu por
 * ultimo, que depende do resto, para primeiro), e so entao fecha os bancos. Uma feature que falha ao parar nao impede
 * as outras de parar nem o banco de fechar.
 */
export function createWorkerRuntime(options: WorkerRuntimeOptions): WorkerRuntime {
  const ordered = options.contexts.flatMap((context) => context.features.map((feature) => ({ context, feature })));
  const started: typeof ordered = [];
  let closing: Promise<void> | undefined;

  const close = (): Promise<void> => {
    closing ??= (async () => {
      const failures: unknown[] = [];
      for (const { context, feature } of [...started].reverse()) {
        try {
          await feature.stop();
        } catch (error) {
          options.logger.error(`[${context.name}] ${feature.name} nao parou: ${error instanceof Error ? error.message : String(error)}`);
          failures.push(error);
        }
      }
      for (const database of options.databases) {
        try {
          await database.close();
        } catch (error) {
          failures.push(error);
        }
      }
      if (failures.length > 0) throw failures[0];
    })();
    return closing;
  };

  return {
    async start(): Promise<void> {
      for (const entry of ordered) {
        started.push(entry);
        try {
          await entry.feature.start();
        } catch (error) {
          await close().catch(() => undefined);
          throw error;
        }
      }
    },
    close,
  };
}
