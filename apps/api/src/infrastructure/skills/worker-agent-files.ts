import { readdir, readFile } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import type { AgentRole } from "@repo/contracts/agent-runs";
import type { SkillFiles } from "@repo/domain";
import type { AppAgentFiles } from "../../features/person-skills/person-skills.usecase";

/** A pasta do worker, a mesma a partir de `src` e de `dist`: os dois apps vao na mesma imagem (`apps/api/Dockerfile`). */
const WORKER_DIR = resolve(__dirname, "../../../../worker");

/**
 * Os textos que o worker da aos agentes, lidos do disco para a pessoa os ver (ADR 0108). Nada aqui importa codigo do worker, e o nome da
 * pasta vem de uma lista fechada, nunca do pedido. Links nao sao seguidos.
 */
export class WorkerAgentFiles implements AppAgentFiles {
  constructor(private readonly dir: string = WORKER_DIR) {}

  skill(name: string): Promise<SkillFiles> {
    return textsOf(join(this.dir, "skills", name));
  }

  role(name: AgentRole): Promise<SkillFiles> {
    return textsOf(join(this.dir, "roles", name));
  }
}

async function textsOf(folder: string): Promise<SkillFiles> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
  return Object.fromEntries(await Promise.all(files.map(async (file) => [relative(folder, file).split(sep).join("/"), await readFile(file, "utf8")] as const)));
}
