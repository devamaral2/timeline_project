import { AGENT_MAIN_FILE, agentFileText, type AgentRole, type ReadableFileDto } from "@repo/contracts";
import { readRoleFiles, readSkillFiles } from "@/lib/api/person-skills";
import { AGENT_TEXTS } from "./texts";

/** O que a ficha abre para ler (ADR 0098): os arquivos de uma skill, ou os do agente como o rascunho o deixa. */
export type ReadingTarget = { kind: "skill"; id: string; name: string } | { kind: "agent"; access: AgentRole; name: string; how: string };

export function readingTexts(target: ReadingTarget): { title: string; note: string } {
  return target.kind === "skill"
    ? { title: target.name, note: AGENT_TEXTS.skillFileNote }
    : { title: AGENT_MAIN_FILE, note: AGENT_TEXTS.agentFileNote };
}

export async function readFiles(target: ReadingTarget): Promise<ReadableFileDto[]> {
  if (target.kind === "skill") return (await readSkillFiles(target.id)).files;
  const { files } = await readRoleFiles(target.access);
  return files.map((file) => (file.path === AGENT_MAIN_FILE ? { ...file, content: agentFileText(file.content, target) } : file));
}
