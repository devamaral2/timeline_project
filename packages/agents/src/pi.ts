import type * as PiAi from "@earendil-works/pi-ai" with { "resolution-mode": "import" };
import type * as PiAgentCore from "@earendil-works/pi-agent-core" with { "resolution-mode": "import" };

/**
 * O pi so existe em ESM e o repositorio e CommonJS: `require` nao o alcanca. Os tipos vem com `resolution-mode: "import"`
 * e o codigo, de um `import()` dinamico, feito uma vez e so quando alguem monta um agente. Quem importa apenas
 * `@repo/agents/store` nunca carrega o pi.
 */
export interface Pi {
  /** `@earendil-works/pi-ai`: modelos, provedores e o provedor roteirizado dos testes. */
  ai: typeof PiAi;
  /** `@earendil-works/pi-agent-core`: o `Agent` e o laco de ferramentas. */
  core: typeof PiAgentCore;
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

export type {
  Agent,
  AgentMessage,
  AgentTool,
  AgentToolResult,
  StreamFn,
} from "@earendil-works/pi-agent-core" with { "resolution-mode": "import" };
export type { Api, AssistantMessage, Model, ToolCall, Usage } from "@earendil-works/pi-ai" with {
  "resolution-mode": "import",
};
