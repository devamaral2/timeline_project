/**
 * Ler, criar, editar e remover os agentes de uma pessoa (spec #509). A API e o worker usam as mesmas funcoes: os prontos
 * nascem na primeira vez que qualquer uma delas olha para a pessoa.
 */
import {
  type CreatePersonAgentInput,
  featuresAfterAccess,
  MAX_PERSON_AGENT_HOW,
  MAX_PERSON_AGENT_NAME,
  MAX_PERSON_AGENT_WHEN,
  MAX_RECEIVING_AGENTS,
  personAgentName,
  personAgentNameKey,
  type PersonAgentTemplateDto,
  RESERVED_PERSON_AGENT_NAMES,
  storedFeatures,
  type UpdatePersonAgentInput,
} from "@repo/contracts";
import { ulid } from "ulid";
import { PersonAgentError, PersonAgentNotFoundError } from "../errors/person-agent.errors";
import type { PersonAgentStore, PersonAgentWrite } from "../ports/person-agent-store";
import { DEFAULT_PERSON_AGENTS, type DefaultPersonAgent, PERSON_AGENT_EXAMPLES } from "../types/default-person-agents";
import type { PersonAgent, StoredPersonAgent } from "../types/person-agent";

export interface PersonAgents {
  /** Os que a pessoa tem: quem recebe pedidos e depois quem trabalha por tras. */
  agents: PersonAgent[];
  /** Os prontos que ela removeu, com os textos de fabrica. */
  removed: DefaultPersonAgent[];
  /** Os exemplos cujo nome ela ainda nao usa. */
  examples: PersonAgentTemplateDto[];
}

/** Sem ajuste nenhum: tudo o que o acesso oferece, qualquer programa no terminal e nenhuma skill instalada. */
const ALL_ALLOWED: Pick<StoredPersonAgent, "features" | "programs" | "skills"> = { features: null, programs: null, skills: [] };

const nextPosition = (rows: readonly StoredPersonAgent[]) => rows.reduce((next, row) => Math.max(next, row.position + 1), 0);

/** Os prontos que a pessoa ainda nao tem linha nenhuma (a removida conta como linha). */
function missingDefaults(rows: readonly StoredPersonAgent[]): StoredPersonAgent[] {
  const first = nextPosition(rows);
  return DEFAULT_PERSON_AGENTS.filter((template) => !rows.some((row) => row.origin === template.origin)).map((template, index) => ({
    ...template,
    id: ulid(),
    ...ALL_ALLOWED,
    model: null,
    position: first + index,
    removed: false,
  }));
}

/** Toda escrita passa por aqui: `decide` ja ve os prontos, para o nome de um deles nunca ser tomado antes de nascer. */
function change<T>(store: PersonAgentStore, userId: string, decide: (rows: readonly StoredPersonAgent[]) => PersonAgentWrite<T>): Promise<T> {
  return store.write(userId, (stored) => {
    const seeds = missingDefaults(stored);
    const outcome = decide([...stored, ...seeds]);
    return { ...outcome, save: [...seeds, ...(outcome.save ?? [])] };
  });
}

const publicAgent = ({ position: _position, removed: _removed, ...agent }: StoredPersonAgent): PersonAgent => agent;

function view(rows: readonly StoredPersonAgent[]): PersonAgents {
  const active = rows
    .filter((row) => !row.removed)
    .sort((left, right) => Number(left.kind !== "receiver") - Number(right.kind !== "receiver") || left.position - right.position);
  const taken = new Set(active.map((row) => personAgentNameKey(row.name)));
  return {
    agents: active.map(publicAgent),
    removed: DEFAULT_PERSON_AGENTS.filter((template) => rows.some((row) => row.removed && row.origin === template.origin)),
    examples: PERSON_AGENT_EXAMPLES.filter((example) => !taken.has(personAgentNameKey(example.name))),
  };
}

export async function readPersonAgents(store: PersonAgentStore, userId: string): Promise<PersonAgents> {
  const rows = await store.list(userId);
  // So a primeira leitura grava.
  if (missingDefaults(rows).length === 0) return view(rows);
  return change(store, userId, (seeded) => ({ result: view(seeded) }));
}

/** O agente em vigor da pessoa, como o le quem vai editar ou remover. */
function activeAgent(rows: readonly StoredPersonAgent[], id: string): StoredPersonAgent {
  const found = rows.find((row) => row.id === id && !row.removed);
  if (!found) throw new PersonAgentNotFoundError();
  return found;
}

/** O agente como vai ficar: os textos aparados e so os campos que valem para o tipo dele, ja conferidos. */
function validated(agent: StoredPersonAgent, rows: readonly StoredPersonAgent[]): StoredPersonAgent {
  const name = personAgentName(agent.name);
  const key = personAgentNameKey(name);
  if (!key) throw new PersonAgentError("agent_name_required");
  if ([...name].length > MAX_PERSON_AGENT_NAME) throw new PersonAgentError("agent_name_too_long");
  const others = rows.filter((row) => !row.removed && row.id !== agent.id);
  if ([...RESERVED_PERSON_AGENT_NAMES, ...others.map((row) => row.name)].some((other) => personAgentNameKey(other) === key)) {
    throw new PersonAgentError("agent_name_taken");
  }
  const when = agent.when.trim();
  const how = agent.how.trim();
  if (agent.kind === "receiver") {
    if (!when) throw new PersonAgentError("agent_when_required");
    if ([...when].length > MAX_PERSON_AGENT_WHEN) throw new PersonAgentError("agent_when_too_long");
  }
  if ([...how].length > MAX_PERSON_AGENT_HOW) throw new PersonAgentError("agent_how_too_long");
  return { ...agent, name, when, how };
}

/**
 * O que o agente fica podendo usar: a lista que veio, cortada no que o acesso oferece. Trocar so o acesso guarda o que ja estava
 * desligado, em vez de religar tudo.
 */
function limitsAfter(agent: StoredPersonAgent, changes: UpdatePersonAgentInput): Pick<StoredPersonAgent, "access" | "features" | "programs" | "skills"> {
  const access = changes.access ?? agent.access;
  if (agent.kind !== "receiver" || !access) return { access: null, ...ALL_ALLOWED };
  const programs = changes.programs === undefined ? agent.programs : changes.programs;
  return {
    access,
    features: changes.features === undefined ? featuresAfterAccess(agent.access ?? access, access, agent.features) : storedFeatures(access, changes.features),
    programs: programs && [...new Set(programs)],
    skills: [...new Set(changes.skills ?? agent.skills)],
  };
}

/** O que a pessoa pode mudar depende do tipo: o "Quando usar" de quem trabalha por tras e as instrucoes da conferencia sao do app. */
function withChanges(agent: StoredPersonAgent, changes: UpdatePersonAgentInput): StoredPersonAgent {
  const receiver = agent.kind === "receiver";
  return {
    ...agent,
    name: changes.name ?? agent.name,
    icon: changes.icon ?? agent.icon,
    when: receiver ? (changes.when ?? agent.when) : agent.when,
    how: agent.kind === "checker" ? agent.how : (changes.how ?? agent.how),
    ...limitsAfter(agent, changes),
    model: changes.model === undefined ? agent.model : changes.model,
  };
}

/** Cria um agente que recebe pedidos ou, com `origin`, traz de volta um pronto removido. */
export async function createPersonAgent(store: PersonAgentStore, userId: string, input: CreatePersonAgentInput): Promise<PersonAgent> {
  return change(store, userId, (rows) => {
    const { origin, ...changes } = input;
    const template = DEFAULT_PERSON_AGENTS.find((item) => item.origin === origin);
    const previous = rows.find((row) => origin !== undefined && row.origin === origin);
    if (previous && !previous.removed) throw new PersonAgentError("agent_origin_in_use");
    const blank: StoredPersonAgent = {
      ...(template ?? { kind: "receiver" as const, origin: null, name: "", icon: input.icon, when: "", how: "", access: "organizador" as const }),
      id: previous?.id ?? ulid(),
      ...ALL_ALLOWED,
      model: null,
      position: nextPosition(rows),
      removed: false,
    };
    const agent = validated(withChanges(blank, changes), rows);
    if (agent.kind === "receiver" && rows.filter((row) => !row.removed && row.kind === "receiver").length >= MAX_RECEIVING_AGENTS) {
      throw new PersonAgentError("agent_limit_reached");
    }
    return { save: [agent], result: publicAgent(agent) };
  });
}

export async function updatePersonAgent(store: PersonAgentStore, userId: string, id: string, changes: UpdatePersonAgentInput): Promise<PersonAgent> {
  return change(store, userId, (rows) => {
    const agent = validated(withChanges(activeAgent(rows, id), changes), rows);
    return { save: [agent], result: publicAgent(agent) };
  });
}

/** O pronto fica marcado, sem o modelo nem os ajustes do que pode usar (que nao voltam se ele voltar); o da pessoa e apagado de vez. */
export async function removePersonAgent(store: PersonAgentStore, userId: string, id: string): Promise<void> {
  await change(store, userId, (rows) => {
    const agent = activeAgent(rows, id);
    if (agent.origin === null) return { delete: agent.id, result: undefined };
    return { save: [{ ...agent, ...ALL_ALLOWED, model: null, removed: true }], result: undefined };
  });
}
