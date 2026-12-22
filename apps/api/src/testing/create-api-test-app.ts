import { createApiRuntime, type ApiRuntime, type CreateApiRuntimeOptions } from "../server/composition-root";
import { startBadgeProxy, testAuthKeys, withBadges } from "./auth-badges";

export interface ApiTestApp {
  /** O endereco do auth de mentira: assina o cracha de quem traz `as(...)` e repassa a API. Os testes falam por ele. */
  url: string;
  /** O endereco da API, sem o auth no meio: so o pedido sem cracha, forjado ou com o cracha de outro pedido usa. */
  apiUrl: string;
  runtime: ApiRuntime;
  close(): Promise<void>;
}

export type ApiTestEnv = Record<string, string>;

/**
 * Sobe a API como o `main.ts` sobe: o runtime do composition root e o mesmo
 * Fastify, com o parser de corpo, o error handler e a documentacao. A unica diferenca e a porta efemera no loopback.
 */
export async function createApiTestApp(env: ApiTestEnv, options: Pick<CreateApiRuntimeOptions, "clock" | "agentsDatabasePath" | "agentRunUpdates" | "logger"> = {}): Promise<ApiTestApp> {
  const previous = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(env)) {
    previous.set(key, process.env[key]);
    process.env[key] = value;
  }

  const restoreEnv = (): void => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };

  let runtime: ApiRuntime | undefined;
  let proxy: Awaited<ReturnType<typeof startBadgeProxy>> | undefined;
  try {
    runtime = await createApiRuntime({
      authKeys: testAuthKeys,
      databasePath: env.API_DATABASE_PATH,
      logger: options.logger ?? { warn() {}, error() {} },
      clock: options.clock,
      agentsDatabasePath: options.agentsDatabasePath,
      agentRunUpdates: options.agentRunUpdates,
    });
    await runtime.start();
    withBadges(runtime.fastify);
    const apiUrl = await runtime.fastify.listen({ port: 0, host: "127.0.0.1" });
    proxy = await startBadgeProxy(apiUrl);
    const opened = proxy;

    return {
      url: opened.url,
      apiUrl,
      runtime,
      close: async () => {
        await opened.close();
        await runtime?.close();
        restoreEnv();
      },
    };
  } catch (error) {
    await proxy?.close();
    await runtime?.close();
    restoreEnv();
    throw error;
  }
}
