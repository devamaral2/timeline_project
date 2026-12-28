import { type ChildProcess, execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import { sleep } from "./files";

const run = promisify(execFile);

/** Por que o modelo nao abriu ou parou, para a pessoa ler. */
export class ModelError extends Error {
  constructor(readonly reason: "memory" | "unsupported" | "process" | "context" | "request", readonly detail = "") {
    super(`${reason}${detail ? `: ${detail}` : ""}`);
    this.name = "ModelError";
  }
}

/** Um `llama-server` no ar com um modelo. */
export interface RunningModel {
  contextTokens: number;
  post(path: string, body: unknown, signal: AbortSignal): Promise<Response>;
  /** Por que o processo acabou, se acabou. */
  death(): ModelError | null;
}

export const CONTEXT_TOKENS = 16384;
const OUTPUT_TAIL = 8000;
const EXACT = new Set(["PATH", "HOME", "USER", "LOGNAME", "LANG", "LANGUAGE", "TZ", "TMPDIR", "TMP", "TEMP", "LD_LIBRARY_PATH", "VK_ICD_FILENAMES", "VK_DRIVER_FILES", "OCL_ICD_VENDORS"]);
const PREFIXES = ["LC_", "GGML_", "CUDA_", "HIP_", "ROCR_", "HSA_", "MESA_", "RADV_", "AMD_"];

/** So o que faz achar os arquivos, o idioma e a placa de video: um segredo do ambiente nunca chega ao modelo, nem `LLAMA_ARG_*`. */
export function engineEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => EXACT.has(name) || PREFIXES.some((prefix) => name.startsWith(prefix))));
}

export function classifyDeath(output: string, signal: NodeJS.Signals | null): ModelError {
  if (signal === "SIGKILL" || /bad_alloc|out of memory|failed to allocate|unable to allocate|cannot allocate memory|not enough memory|insufficient memory|ErrorOutOf(?:Device|Host)Memory/i.test(output)) return new ModelError("memory");
  if (/unknown model architecture|unsupported model|unknown pre-tokenizer|missing tensor|wrong number of tensors|key not found in model/i.test(output)) return new ModelError("unsupported");
  return new ModelError("process", tidy(output));
}

/** As ultimas linhas do programa, sem relogio nem pasta: o caminho traz o nome da pessoa no sistema. */
export function tidy(output: string): string {
  const lines = output.split("\n").map((line) => line.trim().replace(/(?<![\w.-])\/(?:[^\s'":]+\/)+/g, "").replace(/^\d+(?:\.\d+)+\s+[A-Z]\s+/, "")).filter(Boolean);
  return lines.slice(-3).join(" | ").slice(0, 300);
}

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(() => (address && typeof address === "object" ? resolve(address.port) : reject(new Error("no port"))));
    });
  });

interface Loaded extends RunningModel {
  file: string;
  process: ChildProcess;
}

/**
 * Um modelo na memoria por vez, num `llama-server` que so escuta neste computador e com uma senha sorteada a cada abertura. Ele fica no ar um
 * tempo depois da ultima resposta (a proxima nao espera o modelo abrir) e sai sozinho. Quem chama poe os pedidos em fila.
 */
export class LlamaServer {
  private loaded: Loaded | null = null;
  private using: string | null = null;
  private idle: NodeJS.Timeout | undefined;

  constructor(
    private readonly program: () => Promise<string>,
    private readonly options: { idleMs?: number; loadMs?: number; pollMs?: number } = {},
  ) {}

  /** O arquivo do modelo que esta respondendo agora. */
  get busy(): string | null {
    return this.using;
  }

  /** Ha um modelo na memoria, respondendo ou esperando a proxima pergunta. */
  get holding(): boolean {
    return this.using !== null || this.loaded !== null;
  }

  async devices(): Promise<string> {
    const { stdout, stderr } = await run(await this.program(), ["--list-devices"], { timeout: 30_000, env: engineEnvironment(process.env), cwd: tmpdir() });
    return `${stdout}\n${stderr}`;
  }

  async use<T>(file: string, signal: AbortSignal, work: (model: RunningModel) => Promise<T>): Promise<T> {
    clearTimeout(this.idle);
    this.using = file;
    try {
      if (this.loaded?.file !== file || this.loaded.death()) {
        await this.stop();
        this.loaded = await this.start(file, signal);
      }
      return await work(this.loaded);
    } finally {
      this.using = null;
      this.idle = setTimeout(() => void this.stop(), this.options.idleMs ?? 10 * 60_000);
      this.idle.unref();
    }
  }

  /** Tira da memoria o modelo deste arquivo, se for ele que esta la. */
  async unload(file: string): Promise<void> {
    if (this.loaded?.file === file) await this.stop();
  }

  /** Tira o modelo da memoria. */
  async stop(): Promise<void> {
    clearTimeout(this.idle);
    const child = this.loaded?.process;
    this.loaded = null;
    if (child) await end(child);
  }

  private async start(file: string, signal: AbortSignal): Promise<Loaded> {
    const program = await this.program();
    const port = await freePort();
    const key = randomBytes(32).toString("hex");
    signal.throwIfAborted();
    // Uma conversa por vez (`-np 1`): com mais, o servidor divide o contexto entre elas.
    const args = ["-m", file, "--host", "127.0.0.1", "--port", String(port), "-c", String(CONTEXT_TOKENS), "-np", "1", "--no-webui", "--jinja"];
    const child = spawn(program, args, { cwd: tmpdir(), env: { ...engineEnvironment(process.env), LLAMA_API_KEY: key }, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    let death: ModelError | null = null;
    const hear = (chunk: Buffer) => {
      output = (output + chunk.toString("utf8")).slice(-OUTPUT_TAIL);
    };
    child.stdout.on("data", hear);
    child.stderr.on("data", hear);
    child.once("error", (error) => {
      death ??= new ModelError("process", tidy(error.message));
    });
    child.once("close", (_code, ended) => {
      death ??= classifyDeath(output, ended);
    });
    const killOnExit = () => child.kill("SIGKILL");
    process.once("exit", killOnExit);
    child.once("close", () => process.removeListener("exit", killOnExit));

    const call = (path: string, init: RequestInit) => fetch(`http://127.0.0.1:${port}${path}`, { ...init, headers: { ...init.headers, authorization: `Bearer ${key}` } });
    try {
      const deadline = Date.now() + (this.options.loadMs ?? 10 * 60_000);
      for (;;) {
        signal.throwIfAborted();
        if (death) throw death;
        if (Date.now() > deadline) throw new ModelError("process", tidy(output));
        const health = await call("/health", { signal: AbortSignal.timeout(3000) }).catch(() => null);
        await health?.body?.cancel();
        if (health?.ok) break;
        await sleep(this.options.pollMs ?? 250, signal);
      }
      const props = (await (await call("/props", { signal: AbortSignal.timeout(10_000) })).json()) as { default_generation_settings?: { n_ctx?: unknown } };
      const context = props.default_generation_settings?.n_ctx;
      return {
        file, process: child, death: () => death, contextTokens: typeof context === "number" && context > 0 ? context : CONTEXT_TOKENS,
        post: (path, body, abort) => call(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: abort }),
      };
    } catch (error) {
      await end(child);
      throw error;
    }
  }
}

async function end(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null || child.pid === undefined) return;
  const closed = new Promise<void>((resolve) => child.once("close", () => resolve()));
  child.kill("SIGTERM");
  const timer = setTimeout(() => child.kill("SIGKILL"), 4000);
  await closed;
  clearTimeout(timer);
}
