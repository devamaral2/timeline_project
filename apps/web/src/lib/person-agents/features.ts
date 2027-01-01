import { plainText } from "@/lib/tasks/agenda-search";
import {
  AGENT_FEATURES, AGENT_PERMISSIONS, agentFeatureCondition, type AgentFeatureCondition, type AgentFeatureGroup, type AgentFeatureId, agentFeatureTags, type AgentPermission, type AgentRole, agentSkillTopic, enabledFeatures,
  type InstalledSkillDto, isCreatedSkill, isProgramName, MAX_PROGRAMS, permissionsOf, skillsFor, storedFeatures, SUGGESTED_PROGRAMS, switchesOf, withPermission,
} from "@repo/contracts";
import { AGENT_TEXTS, FEATURE_TABS, type FeatureGroupKey, type FeatureTabKey, GROUP_LABELS } from "./texts";

/**
 * O que um agente pode usar, na ficha (ADR 0096): as permissões (ADR 0109), os grupos de recursos e os programas do terminal. Funções puras,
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
export type FeatureItem = FeatureItemTexts & ({ id: AgentFeatureId; installed: false } | { id: string; installed: true; created: boolean });

interface FeatureItemTexts {
  label: string;
  hint: string;
  /** Os assuntos, sem o `#`. */
  tags: readonly string[];
  /** O que falta para ele valer, ainda que ligado. */
  condition: AgentFeatureCondition | null;
  on: boolean;
}

export interface FeatureGroup {
  group: FeatureGroupKey;
  label: string;
  items: FeatureItem[];
  /** Quantos estão ligados, por extenso. */
  count: string;
  allOn: boolean;
}

function countText(items: readonly FeatureItem[]): string {
  const on = items.filter((item) => item.on).length;
  if (on === items.length) return AGENT_TEXTS.allOn;
  return on === 0 ? AGENT_TEXTS.allOff : AGENT_TEXTS.someOn(String(on), String(items.length));
}

const withCount = (group: FeatureGroupKey, items: FeatureItem[]): FeatureGroup => ({
  group, label: GROUP_LABELS[group], items, count: countText(items), allOn: items.every((item) => item.on),
});

/** O grupo de um recurso do app na ficha: as skills se dividem pelo assunto. */
export function groupOf({ id, group }: { id: AgentFeatureId; group: AgentFeatureGroup }): FeatureGroupKey {
  return group === "skills" ? `skills.${agentSkillTopic(id) ?? "code"}` : group;
}

/** Só os grupos que o acesso oferece, na ordem da ficha. As skills da pessoa têm o grupo delas. */
export function featureGroups({ access, features, skills }: Pick<AgentLimits, "access" | "features" | "skills">, installed: readonly InstalledSkillDto[]): FeatureGroup[] {
  const on = enabledFeatures(access, features);
  const offered = AGENT_FEATURES.filter(({ id }) => switchesOf(access).includes(id)).map((feature) => ({
    group: groupOf(feature),
    item: { id: feature.id, label: feature.label, hint: feature.hint, tags: agentFeatureTags(feature.id), condition: agentFeatureCondition(feature.id) ?? null, on: on.includes(feature.id), installed: false as const },
  }));
  const own = skillsFor(access, installed).map((skill) => ({
    id: skill.id, label: skill.name, hint: skill.description, tags: [], condition: skill.onlyWhenAsked ? "asked" as const : null,
    on: skills.includes(skill.id), installed: true as const, created: isCreatedSkill(skill),
  }));
  return FEATURE_TABS.flatMap(({ groups }) => groups).flatMap((group) => {
    const items: FeatureItem[] = group === "skills.own" ? own : offered.filter((entry) => entry.group === group).map(({ item }) => item);
    return items.length === 0 ? [] : [withCount(group, items)];
  });
}

/** Uma aba de "O que pode usar": um tipo de coisa que o agente usa. */
export interface FeatureTab {
  tab: FeatureTabKey;
  title: string;
  hint: string;
  groups: FeatureGroup[];
  /** Quantos estão ligados, em número e por extenso. */
  on: number;
  count: string;
  /** Os assuntos para filtrar, do mais usado ao menos; vazio numa lista curta. */
  tags: string[];
}

/** Uma lista menor que isto se lê de uma vez, sem filtro. */
const MIN_ITEMS_FOR_TAGS = 8;

function tagsOf(items: readonly FeatureItem[]): string[] {
  const tagged = items.filter(({ tags }) => tags.length > 0);
  if (tagged.length < MIN_ITEMS_FOR_TAGS) return [];
  const uses = new Map<string, number>();
  for (const tag of tagged.flatMap(({ tags }) => tags)) uses.set(tag, (uses.get(tag) ?? 0) + 1);
  return [...uses].sort(([, one], [, other]) => other - one).map(([tag]) => tag);
}

/** Uma aba por tipo: skills, MCP, ferramentas e comandos (ADR 0108). A aba sem nenhum grupo no acesso some. */
export function featureTabs(limits: Pick<AgentLimits, "access" | "features" | "skills">, installed: readonly InstalledSkillDto[]): FeatureTab[] {
  const offered = featureGroups(limits, installed);
  return FEATURE_TABS.flatMap(({ tab, title, hint, groups: keys }) => {
    const groups = offered.filter(({ group }) => keys.includes(group));
    const items = groups.flatMap((group) => group.items);
    return items.length === 0 ? [] : [{ tab, title, hint, groups, on: items.filter((item) => item.on).length, count: countText(items), tags: tagsOf(items) }];
  });
}

/** Os grupos só com o que tem o assunto, contados de novo: "Ligar tudo" vale para o que está à vista. */
export const taggedGroups = (groups: readonly FeatureGroup[], tag: string): FeatureGroup[] =>
  groups.map(({ group, items }) => withCount(group, items.filter(({ tags }) => tags.includes(tag)))).filter(({ items }) => items.length > 0);

/** As palavras de uma busca, sem acento nem o `#` de uma tag ou a barra de um comando. */
const searchWords = (query: string): string[] => plainText(query).split(/\s+/).map((word) => word.replace(/^[#/]+/, "")).filter((word) => word !== "");

/** Um `#` sozinho ainda não busca nada. */
export const isSearching = (query: string): boolean => searchWords(query).length > 0;

export interface FeatureMatches {
  tab: FeatureTabKey;
  title: string;
  items: FeatureItem[];
}

/** O que tem todas as palavras no nome, na descrição, nas tags ou no nome do grupo, em todas as abas. */
export function searchFeatures(tabs: readonly FeatureTab[], query: string): FeatureMatches[] {
  const words = searchWords(query);
  return tabs.flatMap(({ tab, title, groups }) => {
    const items = groups.flatMap((group) => group.items.filter(({ label, hint, tags }) => {
      const text = plainText([label, hint, group.label, ...tags].join(" "));
      return words.every((word) => text.includes(word));
    }));
    return items.length === 0 ? [] : [{ tab, title, items }];
  });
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
