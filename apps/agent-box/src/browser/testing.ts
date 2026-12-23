import { existsSync, readdirSync, readFileSync } from "node:fs";
import { connect } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { type FilterProxy, publicDestinations, startFilterProxy } from "@repo/runtime/filter-proxy";

/** SO PARA TESTES: o Chromium de verdade, o de `AGENT_BOX_TEST_CHROMIUM`, o do sistema ou o que o `playwright install` deixou no cache. */
export function findChromium(): string {
  const candidates = [process.env.AGENT_BOX_TEST_CHROMIUM, "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome"];
  const cache = join(homedir(), ".cache", "ms-playwright");
  if (existsSync(cache)) {
    for (const folder of readdirSync(cache).filter((name) => /^chromium-\d+$/.test(name))) {
      for (const arch of ["chrome-linux64", "chrome-linux"]) candidates.push(join(cache, folder, arch, "chrome"));
    }
  }
  const found = candidates.find((path) => path !== undefined && existsSync(path));
  if (!found) throw new Error("Nenhum Chromium para o teste do navegador: instale o do sistema, defina AGENT_BOX_TEST_CHROMIUM ou rode `pnpm exec playwright install chromium`.");
  return found;
}

/** O endereco publico de mentira da internet de teste. */
const TEST_PUBLIC_ADDRESS = "93.184.216.34";

/** O que o proxy de teste recusou (o host de cada pedido), para o teste saber que o navegador passou por ele. */
export interface TestGuard extends FilterProxy {
  readonly refused: string[];
}

/**
 * SO PARA TESTES: o filtro de saida de verdade sobre uma internet de mentira. `*.test` resolve para um endereco publico, e a conexao a
 * ele cai no servidor do teste, no loopback; o resto das regras e o de producao (o loopback literal continua recusado).
 * `interno.test` resolve para um endereco de rede privada.
 */
export async function startTestGuard(): Promise<TestGuard> {
  const refused: string[] = [];
  const proxy = await startFilterProxy({
    policy: publicDestinations({
      lookup: async (host) => {
        if (host === "interno.test") return ["10.0.0.7"];
        return host.endsWith(".test") ? [TEST_PUBLIC_ADDRESS] : [];
      },
    }),
    dial: (address, port) => connect({ host: address === TEST_PUBLIC_ADDRESS ? "127.0.0.1" : address, port }),
    onRefused: ({ host }) => refused.push(host),
  });
  return { url: proxy.url, port: proxy.port, close: () => proxy.close(), refused };
}

/** Um processo do Chromium como o sistema o ve: a linha de comando, e se o sandbox o prendeu (outro espaco de PIDs e seccomp). */
export interface ChromiumProcess {
  pid: number;
  cmdline: string;
  /** O renderer com o sandbox vive num espaco de PIDs proprio e com o filtro do seccomp. */
  sandboxed: boolean;
}

const procFile = (pid: number, file: string): string => {
  try {
    return readFileSync(`/proc/${pid}/${file}`, "utf8");
  } catch {
    return "";
  }
};

/** SO PARA TESTES (Linux): a linha de comando de um processo, com os argumentos separados por espaco. */
export const commandLine = (pid: number): string => procFile(pid, "cmdline").split("\0").join(" ");

/** SO PARA TESTES (Linux): o processo `root` e tudo o que desce dele, lidos de `/proc`. */
export function processFamily(root: number): ChromiumProcess[] {
  const pids = readdirSync("/proc").filter((name) => /^\d+$/.test(name)).map(Number);
  const parentOf = new Map(pids.map((pid) => [pid, Number(/^PPid:\s+(\d+)/m.exec(procFile(pid, "status"))?.[1])]));
  const family = [root];
  for (let index = 0; index < family.length; index += 1) {
    for (const [child, parent] of parentOf) if (parent === family[index] && !family.includes(child)) family.push(child);
  }
  return family.map((pid) => {
    const status = procFile(pid, "status");
    return {
      pid,
      cmdline: commandLine(pid),
      sandboxed: (/^NSpid:(.*)$/m.exec(status)?.[1]?.trim().split(/\s+/).length ?? 0) > 1 && /^Seccomp:\s+2$/m.test(status),
    };
  });
}
