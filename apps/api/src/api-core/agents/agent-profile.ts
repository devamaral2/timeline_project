import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentProfileName, ModelEffort, ModelSelection } from "@repo/contracts";
import { z } from "zod";

/**
 * O perfil de agente (spec #321, ADR 0038): o conjunto fixo de instrucoes, skills, ferramentas, modelo padrao e limites
 * com que uma instancia do pi nasce. Cada perfil e um arquivo `.md` em `profiles/`, no molde dos `agents/*.md` dos
 * passos: frontmatter validado na carga (arquivo quebrado derruba a subida, nao o pedido de alguem) e, no corpo, as
 * instrucoes. O que muda a cada pedido (lista curta, projetos, data, hora, fuso) vai no prompt, nunca aqui.
 */

export const AGENT_PROFILE_NAMES = ["entidades", "refeicoes", "email", "whatsapp", "geral"] as const satisfies readonly AgentProfileName[];

export interface AgentProfile {
  name: AgentProfileName;
  /** O rotulo que as telas mostram ("Entidades"). */
  label: string;
  /** Os nomes das ferramentas do catalogo, e so elas. */
  tools: readonly string[];
  /** Os nomes das skills (`profiles/skills/<nome>/SKILL.md`); o texto delas entra nas instrucoes. */
  skills: readonly string[];
  /** O modelo e o esforco de quando a pessoa nao escolheu. */
  model: ModelSelection;
  /** Teto de idas ao modelo numa execucao; passou, ela falha com o motivo. */
  maxModelCalls: number;
  /** Teto de tempo de um turno de chat, em ms. */
  timeoutMs: number;
  /** Teto de tempo de uma execucao agendada, em ms: maior que o do chat nos perfis de rotina (e-mail, WhatsApp). */
  scheduledTimeoutMs: number;
  /** Teto de custo de uma execucao, em dolares. */
  maxCostUsd: number;
  /** Quem pode usar: todos, ou so o dono das integracoes (`AGENT_OWNER_USER_ID`). */
  users: "all" | "owner";
  /** O corpo do arquivo: as instrucoes do agente. */
  instructions: string;
}

const list = z.string().transform((value) => value.split(",").map((item) => item.trim()).filter(Boolean));

const frontmatterSchema = z.object({
  name: z.enum(AGENT_PROFILE_NAMES),
  label: z.string().min(1),
  tools: list.refine((names) => names.length > 0, "um perfil precisa de ao menos uma ferramenta"),
  skills: list.default([]),
  provider: z.enum(["anthropic", "openai", "openrouter"]),
  model: z.string().min(1),
  effort: z.enum(["low", "medium", "high", "max"]),
  maxModelCalls: z.coerce.number().int().min(1),
  timeoutMs: z.coerce.number().int().positive(),
  scheduledTimeoutMs: z.coerce.number().int().positive().optional(),
  maxCostUsd: z.coerce.number().positive(),
  users: z.enum(["all", "owner"]),
});

/** Valida o arquivo de um perfil: frontmatter completo, nome igual ao do arquivo e instrucoes nao vazias. */
export function parseAgentProfile(source: string, file: string): AgentProfile {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(source);
  if (!match) throw new Error(`${file}: frontmatter ausente`);
  const raw: Record<string, string> = {};
  for (const line of (match[1] ?? "").split("\n")) {
    const separator = line.indexOf(":");
    if (separator > 0) raw[line.slice(0, separator).trim()] = line.slice(separator + 1).trim();
  }
  const parsed = frontmatterSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`${file}: frontmatter invalido (${z.prettifyError(parsed.error)})`);
  const { name, label, tools, skills, provider, model, effort, maxModelCalls, timeoutMs, scheduledTimeoutMs, maxCostUsd, users } = parsed.data;
  if (file !== `${name}.md`) throw new Error(`${file}: name "${name}" deve ser o nome do arquivo`);
  const instructions = (match[2] ?? "").trim();
  if (!instructions) throw new Error(`${file}: instrucoes vazias`);
  return {
    name, label, tools, skills, maxModelCalls, timeoutMs, scheduledTimeoutMs: scheduledTimeoutMs ?? timeoutMs, maxCostUsd, users,
    instructions,
    model: { provider, model, effort: effort as ModelEffort },
  };
}

/** A pasta dos perfis, ao lado deste modulo (o build copia os `.md` para o `dist`). */
export const PROFILES_DIR = join(__dirname, "profiles");

const cache = new Map<string, AgentProfile>();

export function loadAgentProfile(name: AgentProfileName, directory: string = PROFILES_DIR): AgentProfile {
  const key = `${directory}:${name}`;
  let profile = cache.get(key);
  if (!profile) {
    const file = `${name}.md`;
    profile = parseAgentProfile(readFileSync(join(directory, file), "utf8"), file);
    cache.set(key, profile);
  }
  return profile;
}

/** O texto de uma skill do perfil; a que falta derruba a carga. */
export function loadAgentSkill(skill: string, directory: string = PROFILES_DIR): string {
  return readFileSync(join(directory, "skills", skill, "SKILL.md"), "utf8").trim();
}

/** O perfil vale para esta pessoa? Os perfis do dono (e-mail, WhatsApp) recusam as outras contas. */
export function profileAllows(profile: Pick<AgentProfile, "users">, userId: string, ownerUserId: string | undefined): boolean {
  return profile.users === "all" || (ownerUserId !== undefined && userId === ownerUserId);
}
