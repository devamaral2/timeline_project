import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { inheritedEnv } from "../safe-env";
import { UDP_GUARD_FLAGS } from "./guard-flags";

/** A pasta do navegador dentro da pasta do projeto: os prints e os snapshots que o Playwright MCP grava sem nome. */
export const BROWSER_FOLDER = ".browser";

/** As tools que o box nao repassa: `browser_run_code_unsafe` roda codigo solto no processo do Playwright, fora do confinamento. */
const WITHHELD_TOOLS = new Set(["browser_run_code_unsafe"]);

/** As tools do navegador chegam ao modelo com o prefixo `browser_`; as do `@playwright/mcp` ja o trazem, e o que nao trouxer ganha. */
export const browserToolName = (name: string): string => (name.startsWith("browser_") ? name : `browser_${name}`);

export interface BrowserOptions {
  /** O Chromium a usar (`AGENT_BOX_CHROMIUM_PATH`); sem ele o Playwright procura o proprio, que a imagem do box nao traz. */
  executablePath?: string;
  /** O navegador da tela (ADR 0065): com ele o processo se prende ao Chromium que ja esta no ar, em vez de abrir um. */
  cdpEndpoint?: string;
  /** O proxy que filtra por onde o navegador sai (`@repo/runtime/filter-proxy`): sem endereco interno, de loopback nem de metadados. */
  proxyUrl?: string;
  /**
   * A protecao do proprio Chromium (o sandbox). Padrao: ligada. So o box dentro de um conteiner a desliga, onde ela nao sobe
   * (`config.ts`, `browserSandbox`).
   */
  sandbox?: boolean;
  /** Argumentos a mais para o Chromium que o processo abre; so os testes os usam. */
  chromiumArgs?: string[];
}

export interface BrowserToolDefinition {
  /** O nome que o modelo ve (com o prefixo `browser_`). */
  name: string;
  /** O nome que o `@playwright/mcp` conhece. */
  original: string;
  description: string;
  parameters: Record<string, unknown>;
}

export type BrowserContent = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

export interface BrowserCallResult {
  content: BrowserContent[];
  isError: boolean;
}

/** A versao fixada em `package.json`, achada pelo `package.json` dela (o `exports` do pacote nao deixa resolver o `cli.js`). */
function cliPath(): string {
  const require = createRequire(__filename);
  return join(dirname(require.resolve("@playwright/mcp/package.json")), "cli.js");
}

/**
 * O Playwright MCP lista como obrigatorio o argumento que tem valor padrao (o `scale` do print, o `level` do console): quem valida
 * antes de chamar (o worker) recusaria a chamada sem ele. Quem tem padrao nao e obrigatorio.
 */
function optionalWithDefaults(schema: { required?: string[]; properties?: Record<string, unknown> } & Record<string, unknown>): Record<string, unknown> {
  const properties = (schema.properties ?? {}) as Record<string, { default?: unknown } | undefined>;
  const required = (schema.required ?? []).filter((name) => !(properties[name] && "default" in properties[name]));
  const { required: _declared, ...rest } = schema;
  return { ...rest, ...(required.length > 0 ? { required } : {}) };
}

const contentOf =(blocks: unknown): BrowserContent[] => {
  const content: BrowserContent[] = [];
  for (const block of Array.isArray(blocks) ? (blocks as { type?: string; text?: unknown; data?: unknown; mimeType?: unknown }[]) : []) {
    if (block.type === "text" && typeof block.text === "string") content.push({ type: "text", text: block.text });
    else if (block.type === "image" && typeof block.data === "string" && typeof block.mimeType === "string") content.push({ type: "image", data: block.data, mimeType: block.mimeType });
  }
  return content;
};

export interface BrowserProcessOptions extends BrowserOptions {
  /** Obrigatorio: nenhum navegador do box sai para a rede sem o filtro. */
  proxyUrl: string;
  /** A pasta do projeto: a raiz do workspace do Playwright (ele nao le nem grava fora dela) e onde `.browser/` fica. */
  folder: string;
  /** De onde o processo herda (a lista de `safe-env.ts` vale): sem nenhuma variavel do auth. */
  env: Readonly<Record<string, string | undefined>>;
}

/**
 * Um processo `@playwright/mcp` (stdio): sem `file://` nem arquivos fora da pasta do projeto, saidas em `.browser/`. Sobe na primeira
 * chamada e morre no `close`; se cair sozinho, a proxima chamada sobe outro. Sem tela, o Chromium e so dele, sem perfil em disco
 * (`--isolated`), e os processos de duas execucoes nunca se falam. Com a tela (`cdpEndpoint`), ele se prende ao Chromium da pessoa, que
 * nao e filho dele: fechar o processo nao fecha o navegador, e o perfil e um so.
 */
export class BrowserProcess {
  private connecting: Promise<Client> | undefined;
  private transport: StdioClientTransport | undefined;
  private closed = false;
  /** A pasta do arquivo de configuracao do Playwright MCP (os argumentos do Chromium), fora do workspace. */
  private configFolder: string | undefined;

  constructor(private readonly options: BrowserProcessOptions) {}

  /** O pid do processo do Playwright MCP, quando esta no ar. */
  get pid(): number | undefined {
    return this.transport?.pid ?? undefined;
  }

  private client(): Promise<Client> {
    if (this.closed) return Promise.reject(new Error("O navegador desta execução foi fechado."));
    this.connecting ??= this.connect();
    this.connecting.catch(() => {
      this.connecting = undefined;
    });
    return this.connecting;
  }

  private async connect(): Promise<Client> {
    const { folder, executablePath, cdpEndpoint, proxyUrl, sandbox = true } = this.options;
    // O Chromium da tela ja esta no ar com o filtro dele (`screen/computer.ts`): aqui so o que este processo abre.
    const browser = cdpEndpoint
      ? ["--cdp-endpoint", cdpEndpoint]
      : [
          "--headless",
          "--isolated",
          sandbox ? "--sandbox" : "--no-sandbox",
          "--proxy-server",
          proxyUrl,
          // Sem isto o Chromium nao passa pelo proxy o loopback nem o link-local (o metadata de nuvem).
          "--proxy-bypass",
          "<-loopback>",
          "--config",
          await this.launchConfig(),
          ...(executablePath ? ["--executable-path", executablePath] : []),
        ];
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [
        cliPath(),
        ...browser,
        "--ignore-roots",
        // O print fica no arquivo e o modelo o ve com `read`: a imagem nao viaja duas vezes nem entra no diario da chamada.
        "--image-responses",
        "omit",
        "--output-dir",
        join(folder, BROWSER_FOLDER),
      ],
      cwd: folder,
      env: inheritedEnv(this.options.env),
      stderr: "ignore",
    });
    const client = new Client({ name: "braid-agent-box", version: "0.1.0" });
    client.onclose = () => {
      // Caiu sozinho (ou foi fechado): a proxima chamada sobe um processo novo.
      if (this.transport === transport) {
        this.transport = undefined;
        this.connecting = undefined;
      }
    };
    this.transport = transport;
    try {
      await client.connect(transport);
    } catch (error) {
      this.transport = undefined;
      await transport.close().catch(() => undefined);
      throw error;
    }
    return client;
  }

  /** Os argumentos do Chromium nao tem opcao na linha de comando do Playwright MCP: vao pelo arquivo de configuracao dele. */
  private async launchConfig(): Promise<string> {
    this.configFolder ??= await mkdtemp(join(tmpdir(), "agent-box-browser-config-"));
    const path = join(this.configFolder, "config.json");
    await writeFile(path, JSON.stringify({ browser: { launchOptions: { args: [...UDP_GUARD_FLAGS, ...(this.options.chromiumArgs ?? [])] } } }), { mode: 0o600 });
    return path;
  }

  /** As tools do Playwright MCP (o `tools/list` nao abre o Chromium: ele so sobe na primeira acao). */
  async listTools(): Promise<BrowserToolDefinition[]> {
    const { tools } = await (await this.client()).listTools();
    return tools
      .map((tool) => ({ name: browserToolName(tool.name), original: tool.name, description: tool.description ?? tool.name, parameters: optionalWithDefaults(tool.inputSchema) }))
      .filter((tool) => !WITHHELD_TOOLS.has(tool.name));
  }

  async call(original: string, args: unknown, signal: AbortSignal | undefined): Promise<BrowserCallResult> {
    const client = await this.client();
    if (this.options.cdpEndpoint && original !== "browser_tabs") await this.showCurrentTab(client, signal);
    const result = (await client.callTool({ name: original, arguments: (args ?? {}) as Record<string, unknown> }, undefined, {
      ...(signal ? { signal } : {}),
      // O navegador pode demorar numa pagina lenta, e a execucao e que decide quando desistir: o prazo do worker vale.
      timeout: 10 * 60_000,
    })) as { content?: unknown; isError?: boolean };
    return { content: contentOf(result.content), isError: result.isError === true };
  }

  /**
   * Traz para a frente a aba em que o processo age: a pessoa ve o que o agente faz, e o Chromium visivel nao tira print de uma aba
   * escondida (depois de um reinicio, ou de uma aba nova aberta por um clique, a aba visivel pode ser outra).
   */
  private async showCurrentTab(client: Client, signal: AbortSignal | undefined): Promise<void> {
    const options = { ...(signal ? { signal } : {}), timeout: 10_000 };
    try {
      const listed = (await client.callTool({ name: "browser_tabs", arguments: { action: "list" } }, undefined, options)) as { content?: unknown };
      const current = /^- (\d+): \(current\)/m.exec(contentOf(listed.content).map((block) => (block.type === "text" ? block.text : "")).join("\n"))?.[1];
      if (current !== undefined) await client.callTool({ name: "browser_tabs", arguments: { action: "select", index: Number(current) } }, undefined, options);
    } catch {
      // Sem abas, ou um dialogo aberto: a chamada em si diz o que houver.
    }
  }

  /** Mata o processo do Playwright e, com ele, o Chromium que for dele. Idempotente. */
  async close(): Promise<void> {
    this.closed = true;
    const transport = this.transport;
    const pid = this.pid;
    const family = pid === undefined ? [] : await descendants(pid);
    this.transport = undefined;
    this.connecting = undefined;
    await transport?.close().catch(() => undefined);
    if (this.configFolder) await rm(this.configFolder, { recursive: true, force: true });
    this.configFolder = undefined;
    // O que sobrou (um Chromium que nao saiu com o pipe fechado) morre a forca: nada de uma execucao fica de pe depois dela.
    for (const target of pid === undefined ? [] : [...family, pid]) {
      try {
        process.kill(target, "SIGKILL");
      } catch {
        // Ja saiu.
      }
    }
  }
}

/** Os descendentes de um processo (o Chromium e seus filhos pendurados no Playwright MCP), do mais fundo para o mais raso. */
async function descendants(pid: number): Promise<number[]> {
  const parents = new Map<number, number>();
  try {
    for (const name of await readdir("/proc")) {
      if (!/^\d+$/.test(name)) continue;
      // `pid (comm) estado ppid ...`: o `comm` pode ter espacos e parenteses, entao o corte e no ultimo `)`.
      const stat = await readFile(`/proc/${name}/stat`, "utf8").catch(() => "");
      const rest = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      if (rest.length > 1) parents.set(Number(name), Number(rest[1]));
    }
  } catch {
    return [];
  }
  const family = [pid];
  for (let index = 0; index < family.length; index += 1) {
    for (const [child, parent] of parents) if (parent === family[index] && !family.includes(child)) family.push(child);
  }
  return family.slice(1).reverse();
}
