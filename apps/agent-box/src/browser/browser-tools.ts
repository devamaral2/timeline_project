import type { OutputSpill } from "../workspace/output";
import type { BoxTool, ToolContent } from "../workspace/tool";
import { DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES, formatSize, truncateHead } from "../workspace/truncate";
import type { BrowserProcess, BrowserToolDefinition } from "./playwright-mcp";

/**
 * Corta o texto que passa dos limites das outras tools (2000 linhas ou 50 KB), guardando o texto inteiro num arquivo que o `read`
 * alcanca: uma pagina enorme no `browser_network_requests` nao enche o contexto do modelo.
 */
async function capped(text: string, spill: OutputSpill): Promise<string> {
  const cut = truncateHead(text, { maxLines: DEFAULT_MAX_LINES, maxBytes: DEFAULT_MAX_BYTES });
  if (!cut.truncated) return text;
  const { path, stream } = await spill.open("browser");
  await new Promise<void>((done) => stream.end(text, done));
  return `${cut.content}\n\n[Showing the first ${cut.outputLines} of ${cut.totalLines} lines (${formatSize(cut.outputBytes)} of ${formatSize(cut.totalBytes)}). Full output: ${path}]`;
}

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
      for (const block of result.content) content.push(block.type === "text" ? { type: "text", text: await capped(block.text, spill) } : block);
      if (result.isError) throw new Error(content.map((block) => (block.type === "text" ? block.text : "")).join("\n") || `The tool ${definition.name} failed`);
      return { content };
    },
  }));
}
