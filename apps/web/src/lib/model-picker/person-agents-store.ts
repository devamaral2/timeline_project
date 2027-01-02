"use client";

import type { CreatePersonAgentInput, InstalledSkillDto, InstallSkillInput, ModelSelection, PersonAgentDto, PersonAgentsDto, SkillInstallationDto, SkillTextInput, UpdatePersonAgentInput } from "@repo/contracts";
import { useSyncExternalStore } from "react";
import { createPersonAgent, listPersonAgents, removePersonAgent, updatePersonAgent } from "@/lib/api/person-agents";
import { createPersonSkill, installPersonSkill, removePersonSkill, updatePersonSkill } from "@/lib/api/person-skills";
import { clearRouterModel, setRouterModel } from "@/lib/api/providers";
import { EMPTY_MEMORY, type PickerMemory } from "./rules";

/**
 * Os agentes e o modelo do Roteador que o seletor mostra e grava, e o que a pessoa pediu em cada alvo (nível, conexão,
 * chaves), que fica só em memória. A escolha aparece na hora; as gravações de um alvo vão em fila e a que falha volta ao
 * que o servidor tinha, com o aviso ao lado.
 */

/** A chave do Roteador; a de um agente é o id dele. */
export const ROUTER_TARGET = "router";

interface State {
  data: PersonAgentsDto | null;
  failed: boolean;
  /** Os alvos cuja última gravação falhou. */
  unsaved: ReadonlySet<string>;
  memory: Readonly<Record<string, PickerMemory>>;
}

const EMPTY: State = { data: null, failed: false, unsaved: new Set(), memory: {} };
let state = EMPTY;
const listeners = new Set<() => void>();
/** Quantas vezes a lista de agentes mudou por aqui: uma leitura que começou antes já vem velha. */
let changes = 0;
/** A fila de gravações de cada alvo, o número da última e o que o servidor confirmou. */
const queues = new Map<string, Promise<void>>();
const latest = new Map<string, number>();
const confirmed = new Map<string, ModelSelection | null>();

function publish(next: Partial<State>): void {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

function routerSelection(data: PersonAgentsDto): ModelSelection | null {
  return data.router.model ? { ...data.router.model, effort: "medium" } : null;
}

/** O modelo guardado para o Roteador (que não tem esforço) ou um agente. */
export function targetModel(data: PersonAgentsDto, key: string): ModelSelection | null {
  if (key === ROUTER_TARGET) return routerSelection(data);
  return data.agents.find((agent) => agent.id === key)?.model ?? null;
}

function withModel(data: PersonAgentsDto, key: string, model: ModelSelection | null): PersonAgentsDto {
  if (key === ROUTER_TARGET) {
    return { ...data, router: { ...data.router, model: model && { provider: model.provider, model: model.model } } };
  }
  return { ...data, agents: data.agents.map((agent) => (agent.id === key ? { ...agent, model } : agent)) };
}

export async function loadPersonAgents(): Promise<void> {
  publish({ failed: false });
  try {
    await Promise.all(queues.values());
    const before = new Map(latest);
    const seen = changes;
    let data = await listPersonAgents();
    if (seen !== changes) return loadPersonAgents();
    for (const key of [ROUTER_TARGET, ...data.agents.map((agent) => agent.id)]) {
      // O que foi escolhido enquanto a leitura andava vale mais que ela.
      if (latest.get(key) !== before.get(key) && state.data) data = withModel(data, key, targetModel(state.data, key));
      else confirmed.set(key, targetModel(data, key));
    }
    // O aviso de uma gravação que falhou sai com a leitura nova, menos o das que falharam enquanto ela andava.
    publish({ data, unsaved: new Set([...state.unsaved].filter((key) => latest.get(key) !== before.get(key))) });
  } catch {
    publish({ failed: true });
  }
}

export function rememberTarget(key: string, memory: PickerMemory): void {
  publish({ memory: { ...state.memory, [key]: memory } });
}

export function targetMemory(key: string): PickerMemory {
  return state.memory[key] ?? EMPTY_MEMORY;
}

async function write(key: string, model: ModelSelection | null): Promise<void> {
  if (key !== ROUTER_TARGET) await updatePersonAgent(key, { model });
  else if (model) await setRouterModel({ provider: model.provider, model: model.model });
  else await clearRouterModel();
}

/** Grava o modelo de um agente ou do Roteador; `null` tira o modelo próprio. */
export function saveTargetModel(key: string, model: ModelSelection | null): void {
  if (!state.data) return;
  const unsaved = new Set(state.unsaved);
  unsaved.delete(key);
  publish({ data: withModel(state.data, key, model), unsaved });
  const turn = (latest.get(key) ?? 0) + 1;
  latest.set(key, turn);
  queues.set(key, (queues.get(key) ?? Promise.resolve()).then(async () => {
    if (latest.get(key) !== turn) return;
    try {
      await write(key, model);
      confirmed.set(key, model);
    } catch {
      if (latest.get(key) !== turn || !state.data) return;
      publish({ data: withModel(state.data, key, confirmed.get(key) ?? null), unsaved: new Set([...state.unsaved, key]) });
    }
  }));
}

/** Quem recebe pedidos e depois quem trabalha por trás, como o servidor devolve; o novo entra no fim do grupo dele. */
function withAgent(agents: readonly PersonAgentDto[], agent: PersonAgentDto): PersonAgentDto[] {
  if (agents.some((entry) => entry.id === agent.id)) return agents.map((entry) => (entry.id === agent.id ? agent : entry));
  const behind = agents.findIndex((entry) => entry.kind !== "receiver");
  return agent.kind === "receiver" && behind >= 0 ? [...agents.slice(0, behind), agent, ...agents.slice(behind)] : [...agents, agent];
}

/** A mudança aparece já, e a releitura (por trás) traz os removidos e os exemplos; se ela falhar, vale o que está na tela. */
function changed(key: string, agents: (current: readonly PersonAgentDto[]) => PersonAgentDto[]): void {
  changes += 1;
  latest.set(key, (latest.get(key) ?? 0) + 1);
  const unsaved = new Set(state.unsaved);
  unsaved.delete(key);
  publish({ data: state.data && { ...state.data, agents: agents(state.data.agents) }, unsaved });
  void loadPersonAgents();
}

function store(agent: PersonAgentDto): PersonAgentDto {
  confirmed.set(agent.id, agent.model);
  changed(agent.id, (agents) => withAgent(agents, agent));
  return agent;
}

export async function createAgent(input: CreatePersonAgentInput): Promise<PersonAgentDto> {
  return store(await createPersonAgent(input));
}

export async function saveAgent(id: string, input: UpdatePersonAgentInput): Promise<PersonAgentDto> {
  // Um modelo escolhido pelo seletor ainda na fila não pode chegar depois da ficha.
  await queues.get(id);
  return store(await updatePersonAgent(id, input));
}

export async function deleteAgent(id: string): Promise<void> {
  await queues.get(id);
  await removePersonAgent(id);
  confirmed.delete(id);
  changed(id, (agents) => agents.filter((entry) => entry.id !== id));
}

/** As skills da pessoa mudam na hora; uma leitura que começou antes já vem velha. */
function changedSkills(skills: (current: readonly InstalledSkillDto[]) => InstalledSkillDto[]): void {
  changes += 1;
  if (state.data) publish({ data: { ...state.data, skills: skills(state.data.skills) } });
}

/** A skill nova ou mudada, na ordem do nome, como o servidor lista. */
function storeSkill(skill: InstalledSkillDto): InstalledSkillDto {
  changedSkills((current) => [...current.filter((entry) => entry.id !== skill.id), skill].sort((left, right) => (left.name < right.name ? -1 : 1)));
  return skill;
}

/** Instala, ou troca pela versão nova a que já estava (o id é o mesmo). */
export async function installSkill(input: InstallSkillInput): Promise<SkillInstallationDto> {
  const installation = await installPersonSkill(input);
  storeSkill(installation.skill);
  return installation;
}

/** Guarda a skill que a pessoa escreveu; com `id`, troca o texto dela. */
export async function writeSkill(id: string | null, input: SkillTextInput): Promise<InstalledSkillDto> {
  return storeSkill(id === null ? await createPersonSkill(input) : await updatePersonSkill(id, input));
}

export async function deleteSkill(id: string): Promise<void> {
  await removePersonSkill(id);
  changedSkills((current) => current.filter((entry) => entry.id !== id));
}

/** Só para os testes. */
export function resetPersonAgentsStore(): void {
  queues.clear();
  latest.clear();
  confirmed.clear();
  publish(EMPTY);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getSnapshot = () => state;
const getServerSnapshot = () => EMPTY;

export function usePersonAgentsState(): State {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
