import { type ChildProcess, spawn } from "node:child_process";

export interface Launched {
  child: ChildProcess;
  output(): string;
  /** Espera o processo sair e devolve o codigo (ou o sinal, quando morreu por ele). */
  exit(timeoutMs?: number): Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
  /** Espera o texto aparecer na saida. */
  waitForOutput(text: string | RegExp, timeoutMs?: number): Promise<void>;
  kill(signal: NodeJS.Signals): void;
}

/** Sobe um processo de verdade e acompanha a saida dele; `stop` o derruba se o teste falhar antes. */
export function launch(command: string, args: string[], env: Record<string, string | undefined>, cwd: string): Launched {
  const child = spawn(command, args, { cwd, env: env as NodeJS.ProcessEnv, stdio: ["ignore", "pipe", "pipe"] });
  let text = "";
  child.stdout?.on("data", (chunk) => (text += chunk));
  child.stderr?.on("data", (chunk) => (text += chunk));
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    child.on("exit", (code, signal) => resolve({ code, signal }));
  });
  const within = <T>(promise: Promise<T>, timeoutMs: number, what: string): Promise<T> =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${what} nao veio em ${timeoutMs} ms. Saida:\n${text}`)), timeoutMs);
      promise.then(
        (value) => (clearTimeout(timer), resolve(value)),
        (error) => (clearTimeout(timer), reject(error)),
      );
    });
  return {
    child,
    output: () => text,
    exit: (timeoutMs = 20_000) => within(exited, timeoutMs, "a saida do processo"),
    waitForOutput: (expected, timeoutMs = 20_000) =>
      within(
        new Promise<void>((resolve) => {
          const check = () => {
            if (typeof expected === "string" ? text.includes(expected) : expected.test(text)) return resolve();
            setTimeout(check, 20);
          };
          check();
        }),
        timeoutMs,
        `"${expected}"`,
      ),
    kill: (signal) => child.kill(signal),
  };
}
