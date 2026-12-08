// O pi (`@earendil-works/pi-coding-agent`) so existe como modulo ES; a API e CommonJS, entao ele entra por `import()`,
// uma vez, e os tipos vem de `import()` com `resolution-mode` (como o Agent SDK do Claude Code).
type PiModule = typeof import("@earendil-works/pi-coding-agent", { with: { "resolution-mode": "import" } });
type PiAiModule = typeof import("@earendil-works/pi-ai", { with: { "resolution-mode": "import" } });
export type PiSdk = PiModule & { ai: PiAiModule };
export type PiModelRuntime = Awaited<ReturnType<PiModule["ModelRuntime"]["create"]>>;
export type PiModel = NonNullable<ReturnType<PiModelRuntime["getModel"]>>;
export type PiSessionOptions = NonNullable<Parameters<PiModule["createAgentSession"]>[0]>;
export type PiAgentSession = Awaited<ReturnType<PiModule["createAgentSession"]>>["session"];
export type PiToolDefinition = NonNullable<PiSessionOptions["customTools"]>[number];
export type PiSessionEvent = Parameters<Parameters<PiAgentSession["subscribe"]>[0]>[0];
export type PiFileEntries = NonNullable<Parameters<PiModule["SessionManager"]["inMemory"]>[2]>;

let loading: Promise<PiSdk> | undefined;

/** Carrega o SDK do pi (e o `pi-ai` dele) uma vez. Uma falha de carga nao fica guardada: a proxima execucao tenta de novo. */
export function loadPiSdk(): Promise<PiSdk> {
  loading ??= Promise.all([import("@earendil-works/pi-coding-agent"), import("@earendil-works/pi-ai")])
    .then(([coding, ai]) => ({ ...coding, ai }) as PiSdk)
    .catch((error: unknown) => {
      loading = undefined;
      throw error;
    });
  return loading;
}
