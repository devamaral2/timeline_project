import { cappedText, type OutputSpill } from "../workspace/output";
import type { BoxTool, ToolContent } from "../workspace/tool";
import type { BrowserProcess, BrowserToolDefinition } from "./playwright-mcp";

/**
 * As tools `browser_*` de uma execucao: cada uma repassa a chamada ao processo do Playwright MCP dela. O processo so sobe na
 * primeira chamada, e uma falha do navegador volta como falha da ferramenta (o servidor do box a devolve com `isError`).
 */
export function createBrowserTools(
  definitions: readonly BrowserToolDefinition[],
  browser: (signal?: AbortSignal) => Promise<BrowserProcess>,
  spill: OutputSpill,
  { screen = false }: { screen?: boolean } = {},
): BoxTool[] {
  return definitions.map((definition) => ({
    name: definition.name,
    description: definition.description,
    parameters: definition.parameters,
    ...(screen ? { screen } : {}),
    async execute(_toolCallId, params, signal) {
      // O processo vem a cada chamada: o que o box fechou (posse vencida, `release`) nao e reaproveitado, e o novo e registrado.
      const result = await (await browser(signal)).call(definition.original, params, signal);
      const content: ToolContent[] = [];
      for (const block of result.content) content.push(block.type === "text" ? { type: "text", text: await cappedText(block.text, spill, "browser") } : block);
      if (result.isError) throw new Error(content.map((block) => (block.type === "text" ? block.text : "")).join("\n") || `The tool ${definition.name} failed`);
      return { content };
    },
  }));
}
