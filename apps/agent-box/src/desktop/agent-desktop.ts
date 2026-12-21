import { chmod, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { inheritedEnv } from "../safe-env";

/** A pasta de estado do `agent-desktop` dentro da pasta pessoal: as leituras da tela (os refs) ficam nela. */
const STATE_FOLDER = ".agent-desktop";

export interface DesktopOptions {
  /** So os testes trocam o programa: por padrao, o `agent-desktop` da versao fixada em `package.json`, sem `npx` nem download. */
  command?: string;
  args?: string[];
}

export interface DesktopProcessOptions extends DesktopOptions {
  /** De onde o processo herda (a lista de `safe-env.ts` vale): nunca o `AGENT_BOX_TOKEN_SECRET` do box. */
  env: Readonly<Record<string, string | undefined>>;
  /** O que liga o processo a sessao grafica (`DISPLAY`, o barramento D-Bus): vem da tela. */
  session: Readonly<Record<string, string>>;
  /** A pasta do projeto. */
  folder: string;
}

export interface DesktopToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface DesktopCallResult {
  content: { type: "text"; text: string }[];
  isError: boolean;
}

/** O binario nativo que o pacote npm traz para esta plataforma: chamado direto, sem o lancador em Node. */
function binaryPath(): string {
  const require = createRequire(__filename);
  return join(dirname(require.resolve("agent-desktop/package.json")), "bin", `agent-desktop-${process.platform}-${process.arch}`);
}

/**
 * Um processo `agent-desktop mcp` (stdio): a tela pela arvore de acessibilidade. `--headed` porque a tela e de verdade e a pessoa a ve:
 * clique, teclado e rolagem usam entrada fisica no X. Sobe na primeira chamada e morre no `close`; os programas que ele abriu na
 * tela ficam abertos, porque sao do computador da pessoa e nao da execucao.
 */
export class AgentDesktopProcess {
  private connecting: Promise<Client> | undefined;
  private transport: StdioClientTransport | undefined;
  private closed = false;

  constructor(private readonly options: DesktopProcessOptions) {}

  /** O pid do processo, quando esta no ar. */
  get pid(): number | undefined {
    return this.transport?.pid ?? undefined;
  }

  private client(): Promise<Client> {
    if (this.closed) return Promise.reject(new Error("A tela desta execução foi fechada."));
    this.connecting ??= this.connect();
    this.connecting.catch(() => {
      this.connecting = undefined;
    });
    return this.connecting;
  }

  private async connect(): Promise<Client> {
    const env = { ...inheritedEnv(this.options.env), ...this.options.session };
    if (env.HOME) {
      // O `agent-desktop` recusa um diretorio de estado que o grupo ou os outros leem, e o volume pode dar esse modo ao que nasce nele.
      const state = join(env.HOME, STATE_FOLDER);
      await mkdir(state, { recursive: true, mode: 0o700 });
      await chmod(state, 0o700);
    }
    const transport = new StdioClientTransport({
      command: this.options.command ?? binaryPath(),
      args: this.options.args ?? ["mcp", "--headed"],
      cwd: this.options.folder,
      env,
      stderr: "ignore",
    });
    const client = new Client({ name: "braid-agent-box", version: "0.1.0" });
    client.onclose = () => {
      // Caiu sozinho: a proxima chamada sobe um processo novo.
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

  /** As ferramentas do `agent-desktop` (o `tools/list` nao precisa de tela). */
  async listTools(): Promise<DesktopToolDefinition[]> {
    const { tools } = await (await this.client()).listTools();
    return tools.map((tool) => ({ name: tool.name, description: tool.description ?? tool.name, parameters: tool.inputSchema }));
  }

  async call(name: string, args: Record<string, unknown>, signal: AbortSignal | undefined): Promise<DesktopCallResult> {
    const client = await this.client();
    const result = (await client.callTool({ name, arguments: args }, undefined, {
      ...(signal ? { signal } : {}),
      // Uma espera pela tela pode ser longa; quem desiste e a execucao.
      timeout: 10 * 60_000,
    })) as { content?: unknown; isError?: boolean };
    const content = (Array.isArray(result.content) ? (result.content as { type?: string; text?: unknown }[]) : []).flatMap((block) =>
      block.type === "text" && typeof block.text === "string" ? [{ type: "text" as const, text: block.text }] : [],
    );
    return { content, isError: result.isError === true };
  }

  /** Mata o processo na hora (uma acao no ar para aqui). Idempotente. */
  async close(): Promise<void> {
    this.closed = true;
    const transport = this.transport;
    const pid = this.pid;
    this.transport = undefined;
    this.connecting = undefined;
    if (pid !== undefined) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // Ja saiu.
      }
    }
    await transport?.close().catch(() => undefined);
  }
}
