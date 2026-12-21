/**
 * O pi so existe em ESM e o repositorio e CommonJS: `require` nao o alcanca. Os tipos vem de `import()` com
 * `resolution-mode: "import"` (uma importacao so de tipo nao aceita o atributo no Biome) e o codigo, de um `import()`
 * dinamico, feito uma vez e so quando alguem monta um agente. Quem importa apenas `@repo/agents/store` nunca carrega
 * o pi.
 */
type PiAiModule = typeof import("@earendil-works/pi-ai", { with: { "resolution-mode": "import" } });
type PiAgentCoreModule = typeof import("@earendil-works/pi-agent-core", { with: { "resolution-mode": "import" } });

export interface Pi {
  /** `@earendil-works/pi-ai`: modelos, provedores e o provedor roteirizado dos testes. */
  ai: PiAiModule;
  /** `@earendil-works/pi-agent-core`: o `Agent` e o laco de ferramentas. */
  core: PiAgentCoreModule;
}

let loading: Promise<Pi> | undefined;

export function loadPi(): Promise<Pi> {
  loading ??= Promise.all([import("@earendil-works/pi-ai"), import("@earendil-works/pi-agent-core")]).then(
    ([ai, core]) => ({ ai, core }),
    (error: unknown) => {
      // Uma falha de carga (arquivo ausente, versao errada de node) nao deve ficar guardada para sempre.
      loading = undefined;
      throw error;
    },
  );
  return loading;
}

export type Agent = InstanceType<PiAgentCoreModule["Agent"]>;
export type AgentMessage = import("@earendil-works/pi-agent-core", { with: { "resolution-mode": "import" } }).AgentMessage;
export type AgentToolResult<T = unknown> = import(
  "@earendil-works/pi-agent-core",
  { with: { "resolution-mode": "import" } }
).AgentToolResult<T>;
export type StreamFn = import("@earendil-works/pi-agent-core", { with: { "resolution-mode": "import" } }).StreamFn;
export type AgentTool<P extends object = object, D = unknown> = import(
  "@earendil-works/pi-agent-core",
  { with: { "resolution-mode": "import" } }
).AgentTool<P, D>;
// biome-ignore lint/suspicious/noExplicitAny: cada ferramenta tem o seu esquema de parametros; o pi tipa `AgentTool<any>`.
export type AnyAgentTool = AgentTool<any>;
export type Api = import("@earendil-works/pi-ai", { with: { "resolution-mode": "import" } }).Api;
export type Provider = import("@earendil-works/pi-ai", { with: { "resolution-mode": "import" } }).Provider;
export type AssistantMessage = import("@earendil-works/pi-ai", { with: { "resolution-mode": "import" } }).AssistantMessage;
export type Model<A extends Api = Api> = import("@earendil-works/pi-ai", { with: { "resolution-mode": "import" } }).Model<A>;
export type ToolCall = import("@earendil-works/pi-ai", { with: { "resolution-mode": "import" } }).ToolCall;
export type Usage = import("@earendil-works/pi-ai", { with: { "resolution-mode": "import" } }).Usage;
export type AgentOptions = import("@earendil-works/pi-agent-core", { with: { "resolution-mode": "import" } }).AgentOptions;
export type Message = import("@earendil-works/pi-ai", { with: { "resolution-mode": "import" } }).Message;
export type ThinkingLevel = import("@earendil-works/pi-ai", { with: { "resolution-mode": "import" } }).ThinkingLevel;
