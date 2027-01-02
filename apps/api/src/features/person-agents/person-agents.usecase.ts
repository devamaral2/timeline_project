import { type ModelStateSources, providerKeyStates, defaultModelProblem, MODEL_PRIVACY_CODE, MODEL_RETIRED_CODE, routerModelProblem } from "@repo/agents/catalog";
import { HELPER_PROVIDER_REFUSAL, helperRunsOn, type ModelSelection, type PersonAgentDto, type PersonAgentErrorCode, type PersonAgentKind, type PersonAgentsDto } from "@repo/contracts";
import { createPersonAgentInputSchema, updatePersonAgentInputSchema } from "@repo/contracts/schemas";
import {
  createPersonAgent,
  DEFAULT_PERSON_AGENTS,
  PersonAgentError,
  PersonAgentNotFoundError,
  type PersonAgentStore,
  type PersonSkillStore,
  readPersonAgents,
  removePersonAgent,
  updatePersonAgent,
} from "@repo/domain";
import { refuseSensitiveData } from "../../api-core/requests/sensitive-data";
import { BadRequestError, HttpError, NotFoundError } from "../../common/http-errors";
import { installedSkillDto } from "../person-skills/person-skills.usecase";
import type { RouterModelUseCase } from "../router-model/router-model.usecase";

/** Por que a pessoa nao pode usar esta escolha do Claude (local), que nao esta no catalogo de provedores; `undefined` quando pode. */
export type ClaudeLocalProblem = (userId: string, choice: ModelSelection) => Promise<{ message: string; code?: string } | undefined>;

/** Os codigos que dizem que o pedido bate com o que ja existe; os demais sao entrada recusada. */
const CONFLICTS: Partial<Record<PersonAgentErrorCode, true>> = { agent_name_taken: true, agent_limit_reached: true, agent_origin_in_use: true };

const sameChoice = (left: ModelSelection, right: ModelSelection | null) =>
  left.provider === right?.provider && left.model === right.model && left.effort === right.effort &&
  Boolean(left.fast) === Boolean(right.fast) && Boolean(left.ultracode) === Boolean(right.ultracode) &&
  Boolean(left.noDataCollection) === Boolean(right.noDataCollection);

/**
 * Os agentes da pessoa (spec #509). As regras de nome, texto, limite e remocao sao do dominio; aqui ficam a forma da
 * entrada, o sanitizador e a conferencia do modelo, que precisa do catalogo e das chaves dela.
 */
export class PersonAgentsUseCase {
  constructor(
    private readonly store: PersonAgentStore,
    private readonly routerModel: Pick<RouterModelUseCase, "get">,
    private readonly sources: Pick<ModelStateSources, "catalog" | "keys">,
    private readonly claudeLocalProblem: ClaudeLocalProblem,
    private readonly skills: Pick<PersonSkillStore, "list">,
  ) {}

  async list(userId: string): Promise<PersonAgentsDto> {
    const [router, person, skills] = await Promise.all([this.routerModel.get(userId), readPersonAgents(this.store, userId), this.skills.list(userId)]);
    return { router, ...person, agents: person.agents.map((agent) => withInstalled(agent, skills)), skills: skills.map(installedSkillDto) };
  }

  async create(userId: string, body: unknown): Promise<PersonAgentDto> {
    const input = createPersonAgentInputSchema.safeParse(body);
    // Mensagem fixa: a do validador cita nomes de campo que vieram no corpo.
    if (!input.success) throw new BadRequestError('Envie "name" e "icon".');
    const { name, when = "", how = "", model, origin, programs } = input.data;
    refuseSensitiveData(name, when, how, ...(programs ?? []));
    const kind = DEFAULT_PERSON_AGENTS.find((template) => template.origin === origin)?.kind ?? "receiver";
    if (model) await this.refuseUnusableModel(userId, kind, model);
    const installed = await this.skills.list(userId);
    return answer(() => createPersonAgent(this.store, userId, withInstalled(input.data, installed)));
  }

  async update(userId: string, id: string, body: unknown): Promise<PersonAgentDto> {
    const input = updatePersonAgentInputSchema.safeParse(body);
    if (!input.success) throw new BadRequestError("Pedido de agente inválido.");
    const { name = "", when = "", how = "", model, programs } = input.data;
    refuseSensitiveData(name, when, how, ...(programs ?? []));
    if (model) {
      const current = (await readPersonAgents(this.store, userId)).agents.find((agent) => agent.id === id);
      if (!current) throw new NotFoundError(new PersonAgentNotFoundError().message);
      // A ficha manda o modelo que ja estava: a chave que sumiu depois nao impede de mudar o resto.
      if (!sameChoice(model, current.model)) await this.refuseUnusableModel(userId, current.kind, model);
    }
    const installed = await this.skills.list(userId);
    return withInstalled(await answer(() => updatePersonAgent(this.store, userId, id, withInstalled(input.data, installed))), installed);
  }

  async remove(userId: string, id: string): Promise<void> {
    await answer(() => removePersonAgent(this.store, userId, id));
  }

  private async refuseUnusableModel(userId: string, kind: PersonAgentKind, choice: ModelSelection): Promise<void> {
    // O Verificador le o que vem de fora: so o que o Roteador aceita, pela privacidade.
    const checker = kind === "checker";
    if (kind === "helper" && !helperRunsOn(choice.provider)) {
      throw new HttpError(400, HELPER_PROVIDER_REFUSAL, { code: MODEL_RETIRED_CODE });
    }
    if (!checker && choice.provider === "claude_code") {
      const problem = await this.claudeLocalProblem(userId, choice);
      if (problem) throw new HttpError(400, problem.message, { code: problem.code ?? MODEL_RETIRED_CODE });
      return;
    }
    const catalog = await this.sources.catalog(userId);
    if (!catalog) throw new HttpError(503, "A lista de provedores ainda não foi publicada. Tente de novo em instantes.");
    const keys = { ...providerKeyStates(catalog, await this.sources.keys(userId)), catalog };
    const privacy = checker ? routerModelProblem(choice, keys) : undefined;
    if (privacy?.code === MODEL_PRIVACY_CODE) {
      throw new HttpError(400, "O Verificador só aceita modelos do OpenRouter, o que deixa exigir que nada seja guardado nem usado para treino.", {
        code: privacy.code,
      });
    }
    const problem = privacy ?? defaultModelProblem(choice, keys);
    if (problem) throw new HttpError(400, problem.message, { code: problem.code });
  }
}

/** So as skills que ainda estao instaladas: remover uma nao mexe nos agentes, e o id dela nunca volta. */
function withInstalled<Agent extends { skills?: string[] }>(agent: Agent, installed: readonly { id: string }[]): Agent {
  if (!agent.skills?.length) return agent;
  return { ...agent, skills: agent.skills.filter((id) => installed.some((skill) => skill.id === id)) };
}

/** Os erros do dominio como a resposta os diz: o `code` e o que a tela traduz. */
async function answer<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof PersonAgentNotFoundError) throw new NotFoundError(error.message);
    if (error instanceof PersonAgentError) throw new HttpError(CONFLICTS[error.code] ? 409 : 400, error.message, { code: error.code });
    throw error;
  }
}
