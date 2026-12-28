import {
  AGENT_FEATURE_GROUPS, AGENT_FEATURES, AGENT_PERMISSIONS, type AgentFeatureGroup, type AgentFeatureId, type AgentPermission, type AgentRole, enabledFeatures,
  type InstalledSkillDto, isProgramName, MAX_PROGRAMS, permissionsOf, skillsFor, storedFeatures, SUGGESTED_PROGRAMS, switchesOf, withPermission,
} from "@repo/contracts";
import { AGENT_TEXTS, FEATURE_SECTIONS, GROUP_LABELS } from "./texts";

/**
 * O que um agente pode usar, na ficha (ADR 0096): as permissões (ADR 0102), os grupos de recursos e os programas do terminal. Funções puras,
 * sem React, para o Android as reproduzir pelas fixtures.
 */

/** O pedaço do rascunho que estas regras leem e mudam. */
export interface AgentLimits {
  access: AgentRole;
  /** `null`: tudo o que o acesso oferece, menos o que só a pessoa liga. */
  features: AgentFeatureId[] | null;
  /** Os ids das skills instaladas que ele usa (ADR 0097). */
  skills: string[];
  /** `null`: qualquer programa. */
  programs: string[] | null;
  /** O nome de programa que está sendo escrito; salvar com ele o acrescenta. */
  typedProgram: string;
}

export const ALL_ALLOWED: Omit<AgentLimits, "access"> = { features: null, skills: [], programs: null, typedProgram: "" };

/** Um interruptor da ficha: um recurso do app ou uma skill que a pessoa instalou. */
export type FeatureItem = FeatureItemTexts & ({ id: AgentFeatureId; installed: false } | { id: string; installed: true });

interface FeatureItemTexts {
  label: string;
  hint: string;
  on: boolean;
}

export interface FeatureGroup {
  group: AgentFeatureGroup;
  label: string;
  items: FeatureItem[];
  /** Quantos estão ligados, por extenso. */
  count: string;
  allOn: boolean;
}

function countText(on: number, total: number): string {
  if (on === total) return AGENT_TEXTS.allOn;
  return on === 0 ? AGENT_TEXTS.allOff : AGENT_TEXTS.someOn(String(on), String(total));
}

/** Só os grupos que o acesso oferece, na ordem da ficha. As skills instaladas vêm depois das do app. */
export function featureGroups({ access, features, skills }: Pick<AgentLimits, "access" | "features" | "skills">, installed: readonly InstalledSkillDto[]): FeatureGroup[] {
  const offered = switchesOf(access);
  const on = enabledFeatures(access, features);
  return AGENT_FEATURE_GROUPS.flatMap((group) => {
    const items: FeatureItem[] = AGENT_FEATURES.filter((feature) => feature.group === group && offered.includes(feature.id)).map(({ id, label, hint }) => ({ id, label, hint, on: on.includes(id), installed: false }));
    if (group === "skills") {
      items.push(...skillsFor(access, installed).map(({ id, name, description }) => ({ id, label: name, hint: description, on: skills.includes(id), installed: true as const })));
    }
    if (items.length === 0) return [];
    const lit = items.filter((item) => item.on).length;
    return [{ group, label: GROUP_LABELS[group], items, count: countText(lit, items.length), allOn: lit === items.length }];
  });
}

export interface FeatureSection {
  title: string;
  hint: string;
  groups: FeatureGroup[];
}

/** Os grupos em seções: ferramentas, MCP, skills e comandos (ADR 0098). A seção sem nenhum grupo no acesso some. */
export function featureSections(limits: Pick<AgentLimits, "access" | "features" | "skills">, installed: readonly InstalledSkillDto[]): FeatureSection[] {
  const offered = featureGroups(limits, installed);
  return FEATURE_SECTIONS.map(({ title, hint, groups }) => ({ title, hint, groups: offered.filter(({ group }) => groups.includes(group)) })).filter(({ groups }) => groups.length > 0);
}

/** Liga ou desliga um interruptor, ou um grupo inteiro. */
export function withItems<Draft extends AgentLimits>(draft: Draft, items: readonly FeatureItem[], on: boolean): Draft {
  const ids = items.flatMap((item) => (item.installed ? [] : [item.id]));
  const skills = items.flatMap((item) => (item.installed ? [item.id] : []));
  const rest = enabledFeatures(draft.access, draft.features).filter((id) => !ids.includes(id));
  const others = draft.skills.filter((id) => !skills.includes(id));
  return {
    ...draft,
    features: ids.length > 0 ? storedFeatures(draft.access, on ? [...rest, ...ids] : rest) : draft.features,
    skills: on ? [...others, ...skills] : others,
  };
}

export interface PermissionItem {
  id: AgentPermission;
  label: string;
  hint: string;
  on: boolean;
}

/** As cinco permissões, na ordem da ficha. */
export function permissionItems(limits: Pick<AgentLimits, "access" | "features">): PermissionItem[] {
  const on = permissionsOf(limits);
  return AGENT_PERMISSIONS.map(({ id, label, hint }) => ({ id, label, hint, on: on.includes(id) }));
}

/** Liga ou desliga uma permissão, com os recursos dela. */
export function withPermissionItem<Draft extends AgentLimits>(draft: Draft, permission: AgentPermission, on: boolean): Draft {
  return { ...draft, ...withPermission(draft, permission, on) };
}

/** A lista de programas só faz sentido com o terminal, ou com a tela, que também abre programas. */
export function showsPrograms({ access, features }: Pick<AgentLimits, "access" | "features">): boolean {
  const on = enabledFeatures(access, features);
  return on.includes("computer.terminal") || on.includes("computer.desktop");
}

/** "Só os que eu escolher" começa com os sugeridos ligados: a pessoa tira o que não quer. */
export function withAnyProgram<Draft extends AgentLimits>(draft: Draft, any: boolean): Draft {
  if (any === (draft.programs === null)) return draft;
  return { ...draft, programs: any ? null : [...SUGGESTED_PROGRAMS], typedProgram: "" };
}

export interface ProgramItem {
  name: string;
  on: boolean;
}

/** Os sugeridos, na ordem deles, e depois os que a pessoa escreveu. */
export function programItems(programs: readonly string[]): ProgramItem[] {
  const own = programs.filter((name) => !(SUGGESTED_PROGRAMS as readonly string[]).includes(name));
  return [...SUGGESTED_PROGRAMS, ...own].map((name) => ({ name, on: programs.includes(name) }));
}

export function withProgram<Draft extends AgentLimits>(draft: Draft, name: string, on: boolean): Draft {
  const rest = (draft.programs ?? []).filter((program) => program !== name);
  return { ...draft, programs: on ? [...rest, name] : rest };
}

/** O que impede de acrescentar o programa escrito; `undefined` também quando não há nada escrito. */
export function programError(draft: AgentLimits): string | undefined {
  const name = draft.typedProgram.trim();
  if (!name || draft.programs === null || !showsPrograms(draft)) return undefined;
  if (!isProgramName(name)) return AGENT_TEXTS.programInvalid;
  return !draft.programs.includes(name) && draft.programs.length >= MAX_PROGRAMS ? AGENT_TEXTS.programLimit(String(MAX_PROGRAMS)) : undefined;
}

/** O programa escrito entra na lista e o campo esvazia; o que não é um nome fica no campo. */
export function withTypedProgram<Draft extends AgentLimits>(draft: Draft): Draft {
  const name = draft.typedProgram.trim();
  if (!name || draft.programs === null || !showsPrograms(draft) || programError(draft)) return draft;
  return { ...draft, programs: draft.programs.includes(name) ? draft.programs : [...draft.programs, name], typedProgram: "" };
}
