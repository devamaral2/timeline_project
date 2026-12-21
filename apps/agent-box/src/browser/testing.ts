import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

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
