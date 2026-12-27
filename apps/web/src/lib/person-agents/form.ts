import {
  type CreatePersonAgentInput, helperRunsOn, MAX_PERSON_AGENT_HOW, MAX_PERSON_AGENT_NAME, MAX_PERSON_AGENT_WHEN, type ModelCompanyDto,
  type ModelProvider, type ModelSelection, PERSON_AGENT_ERROR_MESSAGES, type PersonAgentDto, type PersonAgentErrorCode, type PersonAgentIcon,
  type PersonAgentKind, type PersonAgentOrigin, type PersonAgentTemplateDto, personAgentName, personAgentNameKey,
  type RemovedPersonAgentDto, RESERVED_PERSON_AGENT_NAMES, type UpdatePersonAgentInput,
} from "@repo/contracts";
import { findChoice, isRestricted, type PickerTargetKind } from "@/lib/model-picker/rules";
import { PICKER_TEXTS } from "@/lib/model-picker/texts";
import { type AgentLimits, ALL_ALLOWED, programError, withTypedProgram } from "./features";
import { MODEL_REFUSALS } from "./texts";

/**
 * As regras da ficha de um agente (spec #509): o rascunho, o que um exemplo preenche, o que vai no pedido, o que impede de
 * salvar e em que campo cada recusa aparece. Funções puras, sem React, para o Android as reproduzir pelas fixtures.
 */

export interface AgentDraft extends AgentLimits {
  kind: PersonAgentKind;
  /** Qual dos prontos volta ao salvar um agente novo. */
  origin: PersonAgentOrigin | null;
  name: string;
  icon: PersonAgentIcon;
  when: string;
  how: string;
  model: ModelSelection | null;
  /** A pessoa escolheu um modelo nesta ficha; sem isso, salvar não mexe no modelo guardado. */
  modelChanged: boolean;
}

export const NEW_DRAFT: AgentDraft = {
  kind: "receiver", origin: null, name: "", icon: "lightbulb", when: "", how: "", access: "organizador", ...ALL_ALLOWED, model: null, modelChanged: false,
};

export function agentDraft({ kind, origin, name, icon, when, how, access, features, skills, programs, model }: PersonAgentDto): AgentDraft {
  return { kind, origin, name, icon, when, how, access: access ?? "organizador", features, skills, programs, typedProgram: "", model, modelChanged: false };
}

/** O seletor de cada tipo: o Verificador tem a regra de privacidade e o Subagente, a dele (`helperRunsOn`). */
export function agentPickerKind(kind: PersonAgentKind): PickerTargetKind {
  return kind === "receiver" ? "agent" : kind;
}

function takesModel(kind: PersonAgentKind, { provider }: ModelSelection, privateProviders: readonly ModelProvider[]): boolean {
  if (kind === "checker") return privateProviders.includes(provider);
  return kind !== "helper" || helperRunsOn(provider);
}

/** Um exemplo ou um pronto removido sobrescreve a ficha; o modelo já escolhido fica, se o tipo novo o aceita. */
export function withTemplate(
  draft: AgentDraft, template: PersonAgentTemplateDto | RemovedPersonAgentDto, privateProviders: readonly ModelProvider[],
): AgentDraft {
  const { name, icon, when, how, access } = template;
  const removed = "origin" in template ? template : undefined;
  const kind = removed?.kind ?? "receiver";
  const model = draft.model && takesModel(kind, draft.model, privateProviders) ? draft.model : null;
  return { ...draft, name, icon, when, how, access: access ?? "organizador", ...ALL_ALLOWED, kind, origin: removed?.origin ?? null, model };
}

/** O que a pessoa digitou, cortado no limite em pontos de código (o `maxlength` conta unidades UTF-16). */
export function limitName(value: string): string {
  return [...value].slice(0, MAX_PERSON_AGENT_NAME).join("");
}

export type AgentField = "name" | "when" | "how" | "program" | "model" | "form";
export type AgentErrors = Partial<Record<AgentField, string>>;

/** A ordem dos campos na ficha: o foco vai ao primeiro com erro. */
export const AGENT_FIELDS: readonly AgentField[] = ["name", "when", "how", "program", "model", "form"];

/** O que impede de salvar, antes de perguntar ao servidor; `agentId` é o agente em edição. */
export function draftErrors(draft: AgentDraft, agentId: string | null, agents: readonly PersonAgentDto[]): AgentErrors {
  const errors: AgentErrors = {};
  const message = (code: PersonAgentErrorCode) => PERSON_AGENT_ERROR_MESSAGES[code];
  const key = personAgentNameKey(draft.name);
  const others = [...RESERVED_PERSON_AGENT_NAMES, ...agents.filter((agent) => agent.id !== agentId).map((agent) => agent.name)];
  if (!key) errors.name = message("agent_name_required");
  else if ([...personAgentName(draft.name)].length > MAX_PERSON_AGENT_NAME) errors.name = message("agent_name_too_long");
  else if (others.some((name) => personAgentNameKey(name) === key)) errors.name = message("agent_name_taken");
  if (draft.kind === "receiver") {
    const when = draft.when.trim();
    if (!when) errors.when = message("agent_when_required");
    else if ([...when].length > MAX_PERSON_AGENT_WHEN) errors.when = message("agent_when_too_long");
    const program = programError(draft);
    if (program) errors.program = program;
  }
  if (draft.kind !== "checker" && [...draft.how.trim()].length > MAX_PERSON_AGENT_HOW) errors.how = message("agent_how_too_long");
  return errors;
}

/** Só os campos que o tipo tem. O programa que ficou escrito no campo entra na lista. */
function fields(draft: AgentDraft) {
  const { kind, name, icon, when, how, access, features, skills, programs } = withTypedProgram(draft);
  return {
    name: name.trim(),
    icon,
    ...(kind === "receiver" ? { when: when.trim(), access, features, skills, programs } : {}),
    ...(kind === "checker" ? {} : { how: how.trim() }),
  };
}

export function createInput(draft: AgentDraft): CreatePersonAgentInput {
  return { ...fields(draft), ...(draft.origin ? { origin: draft.origin } : {}), ...(draft.model ? { model: draft.model } : {}) };
}

export function updateInput(draft: AgentDraft): UpdatePersonAgentInput {
  return { ...fields(draft), ...(draft.modelChanged ? { model: draft.model } : {}) };
}

const CODE_FIELDS: Record<PersonAgentErrorCode, AgentField> = {
  agent_name_required: "name",
  agent_name_too_long: "name",
  agent_name_taken: "name",
  agent_when_required: "when",
  agent_when_too_long: "when",
  agent_how_too_long: "how",
  agent_limit_reached: "form",
  agent_origin_in_use: "form",
};

/** A recusa do servidor no campo que a causou; `undefined` quando o código não diz qual é. */
export function refusal(code: string | undefined): { field: AgentField; text: string } | undefined {
  if (!code) return undefined;
  if (Object.hasOwn(CODE_FIELDS, code)) {
    const known = code as PersonAgentErrorCode;
    return { field: CODE_FIELDS[known], text: PERSON_AGENT_ERROR_MESSAGES[known] };
  }
  const model = Object.hasOwn(MODEL_REFUSALS, code) ? MODEL_REFUSALS[code] : undefined;
  return model ? { field: "model", text: model } : undefined;
}

export interface ModelSummary {
  name: string;
  /** A conexão ("Anthropic"), quando as opções a conhecem. */
  via?: string | undefined;
  /** De quem é o logo; ausente sem modelo próprio. */
  logo?: { company?: string | undefined; provider: ModelProvider } | undefined;
}

/** O modelo de um agente ou do Roteador como a tela o diz. */
export function modelSummary(
  kind: PickerTargetKind, model: Pick<ModelSelection, "provider" | "model"> | null, companies: readonly ModelCompanyDto[],
): ModelSummary {
  if (!model) return { name: isRestricted(kind) ? PICKER_TEXTS.appModel : PICKER_TEXTS.followConversation };
  const choice = findChoice(companies, model);
  return {
    name: choice?.model.name ?? model.model,
    via: choice?.connection.name,
    logo: { company: choice?.company.id, provider: model.provider },
  };
}
