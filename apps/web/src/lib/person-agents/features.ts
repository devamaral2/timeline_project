import {
  AGENT_FEATURE_GROUPS, AGENT_FEATURES, type AgentFeatureGroup, type AgentFeatureId, type AgentRole, enabledFeatures, featuresAfterAccess, featuresOf,
  isProgramName, MAX_PROGRAMS, storedFeatures, SUGGESTED_PROGRAMS,
} from "@repo/contracts";
import { AGENT_TEXTS, GROUP_LABELS } from "./texts";

/**
 * O que um agente pode usar, na ficha (ADR 0095): os grupos de recursos do acesso dele e os programas do terminal. Funções puras,
 * sem React, para o Android as reproduzir pelas fixtures.
 */

/** O pedaço do rascunho que estas regras leem e mudam. */
export interface AgentLimits {
  access: AgentRole;
  /** `null`: tudo o que o acesso oferece. */
  features: AgentFeatureId[] | null;
  /** `null`: qualquer programa. */
  programs: string[] | null;
  /** O nome de programa que está sendo escrito; salvar com ele o acrescenta. */
  typedProgram: string;
}

export const ALL_ALLOWED: Omit<AgentLimits, "access"> = { features: null, programs: null, typedProgram: "" };

export interface FeatureItem {
  id: AgentFeatureId;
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

/** Só os grupos que o acesso oferece, na ordem da ficha. */
export function featureGroups({ access, features }: Pick<AgentLimits, "access" | "features">): FeatureGroup[] {
  const offered = featuresOf(access);
  const on = enabledFeatures(access, features);
  return AGENT_FEATURE_GROUPS.flatMap((group) => {
    const items = AGENT_FEATURES.filter((feature) => feature.group === group && offered.includes(feature.id)).map(({ id, label, hint }) => ({ id, label, hint, on: on.includes(id) }));
    if (items.length === 0) return [];
    const lit = items.filter((item) => item.on).length;
    return [{ group, label: GROUP_LABELS[group], items, count: countText(lit, items.length), allOn: lit === items.length }];
  });
}

/** Liga ou desliga um recurso, ou um grupo inteiro. */
export function withFeatures<Draft extends AgentLimits>(draft: Draft, ids: readonly AgentFeatureId[], on: boolean): Draft {
  const rest = enabledFeatures(draft.access, draft.features).filter((id) => !ids.includes(id));
  return { ...draft, features: storedFeatures(draft.access, on ? [...rest, ...ids] : rest) };
}

/** Trocar o acesso guarda o que a pessoa já desligou. */
export function withAccess<Draft extends AgentLimits>(draft: Draft, access: AgentRole): Draft {
  return { ...draft, access, features: featuresAfterAccess(draft.access, access, draft.features) };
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
