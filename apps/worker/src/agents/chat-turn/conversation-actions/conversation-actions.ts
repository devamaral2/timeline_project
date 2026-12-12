import type { AgentCapability, AnyAgentTool } from "@repo/agents";
import type { AgentRun, AgentsStore } from "@repo/agents/store";
import { findProjectByName, type ProjectQuery, type ProjectRef, reviewFlagsOf } from "@repo/domain";

export const CONVERSATION_ACTIONS_CAPABILITY = "conversation-actions";
export const SET_PROJECT_TOOL = "set_conversation_project";
export const SEND_TO_REVIEW_TOOL = "send_conversation_to_review";

/** O que a ferramenta devolve ao modelo: a frase pronta, para ele so repetir (as mesmas das rotas `.../project` e `.../skip-review`). */
export const projectMovedMessage = (project: ProjectRef): string => `A conversa está no projeto ${project.name}.`;
export const SENT_TO_REVIEW_MESSAGE = "A conversa está para revisão: Revisada e Guardada ficaram desligadas.";

const INSTRUCTION = [
  `Tool ${SET_PROJECT_TOOL}: puts THIS conversation in a project, when the owner asks for it ("coloque esta conversa no projeto Casa"). A conversation starts in the "diario" project and only moves when asked. Pass the project name as the owner said it (case, accents and a leading "projeto" do not matter). If the tool says it did not find the project, tell the owner that and which projects exist; never guess another project and never create one this way.`,
  `Tool ${SEND_TO_REVIEW_TOOL}: sends THIS conversation to review, when the owner asks for it ("manda esta conversa para revisão"): it turns off Revisada and Guardada, so the conversation stays "to review" until the owner marks it. Never call it on your own initiative.`,
  "Both act on the conversation of this chat only and take no conversation id. Tell the owner in one sentence what you did.",
].join("\n");

const PROJECT_MAX = 200;

/** Onde a execucao guarda o resultado de cada chamada ja aplicada: `meta` e mesclado por chave de primeiro nivel, uma chave por chamada. */
const appliedKey = (toolCallId: string): string => `conversationAction:${toolCallId}`;

export interface ConversationActionsOptions {
  /** O `agents.db`: a conversa e os metadados da execucao. */
  store: Pick<AgentsStore, "conversations" | "runs">;
  /** O catalogo de projetos do `app.db`; so o do usuario da execucao e consultado. */
  projects: Pick<ProjectQuery, "list">;
  /** O turno que chama: o usuario e a conversa saem dele, nunca de um argumento do modelo. */
  run: Pick<AgentRun, "id" | "userId" | "conversationId">;
}

function textResult(text: string) {
  return { content: [{ type: "text" as const, text }], details: null };
}

function projectArgument(params: unknown): string {
  const value = (params as { project?: unknown } | null | undefined)?.project;
  const project = typeof value === "string" ? value.trim() : "";
  if (project === "") throw new Error("The argument \"project\" is required: the project name as the owner said it");
  if (project.length > PROJECT_MAX) throw new Error(`The argument "project" is longer than ${PROJECT_MAX} characters`);
  return project;
}

/**
 * As acoes do chat sobre a propria conversa (ADR 0026): `set_conversation_project` e `send_conversation_to_review`. Elas
 * davam a ferramenta MCP da agenda e a `ConversationActionsFromUseCases` da API; aqui rodam no worker, no `agents.db`, com o
 * mesmo efeito das rotas `PUT /api/requests/:id/project` e `.../skip-review` com o turno aberto:
 *
 * - projeto: `agent_conversations.project_id`, achado pelo nome entre os projetos DO USUARIO (o id tambem vale); nome que nao
 *   existe nao muda nada, nao cria projeto e responde com os que existem (erro da ferramenta, para o modelo contar);
 * - revisao: `meta` `skipReview` e `bookmarked` desligadas e `situation` apagada (`null`), de modo que o fim do turno deixa
 *   a conversa `to_review` (a leitura compativel deriva a situacao das flags).
 *
 * A conversa e a da execucao: nenhuma ferramenta recebe id de conversa. Execucao sem conversa nao tem capability
 * (`undefined`). Cada chamada guarda o resultado em `run.meta` sob o `toolCallId`; repetir a MESMA chamada (nova tentativa, retomada
 * do runtime) devolve o resultado guardado sem gravar de novo, entao nao desfaz o que a pessoa mudou no app entre a queda e a
 * retomada. Chamadas diferentes aplicam de novo. As escritas sao absolutas (nunca "alternar"), e o runtime cerca cada chamada
 * com `tool.started` e `tool.finished` conferidos pelo lease; o titulo (`store.conversations.update`) escreve do mesmo jeito.
 */
export function createConversationActionsCapability(options: ConversationActionsOptions): AgentCapability | undefined {
  const { store, projects, run } = options;
  const { conversationId, userId } = run;
  if (!conversationId) return undefined;

  /** Aplica uma vez por `toolCallId`: a segunda chamada igual devolve a frase da primeira. */
  async function once(toolCallId: string, apply: () => Promise<string>): Promise<string> {
    const key = appliedKey(toolCallId);
    const stored = (await store.runs.get(run.id, userId))?.meta[key];
    if (typeof stored === "string") return stored;
    const message = await apply();
    await store.runs.setMeta(run.id, { [key]: message }, { userId });
    return message;
  }

  const setProject: AnyAgentTool = {
    name: SET_PROJECT_TOOL,
    label: "Set conversation project",
    description:
      "Puts THIS chat conversation in a project, when the owner asks for it. Pass the project name as the owner said it (case, accents and a leading 'projeto' do not matter). Errors with the projects that exist when the name matches none; never creates a project. Calling it again with the same tool call changes nothing.",
    parameters: {
      type: "object",
      properties: { project: { type: "string", description: "The project name as the owner said it." } },
      required: ["project"],
    },
    execute: async (toolCallId, params) => {
      const said = projectArgument(params);
      return textResult(
        await once(toolCallId, async () => {
          const catalog = await projects.list(userId);
          const project = catalog.find((candidate) => candidate.id === said) ?? findProjectByName(catalog, said);
          if (!project) {
            throw new Error(`Não encontrei o projeto "${said}". Os projetos que existem: ${catalog.map((candidate) => candidate.name).join(", ")}.`);
          }
          if (!(await store.conversations.update(conversationId, { projectId: project.id }, userId))) {
            throw new Error(`Conversation not found: ${conversationId}`);
          }
          return projectMovedMessage(project);
        }),
      );
    },
  };

  const sendToReview: AnyAgentTool = {
    name: SEND_TO_REVIEW_TOOL,
    label: "Send conversation to review",
    description:
      "Sends THIS chat conversation to review, when the owner asks for it: turns off Revisada and Guardada so the conversation stays 'to review' until the owner marks it. Never call it on your own initiative. Calling it again with the same tool call changes nothing.",
    parameters: { type: "object", properties: {} },
    execute: async (toolCallId) =>
      textResult(
        await once(toolCallId, async () => {
          // O turno esta aberto (e o que esta chamando): so a escolha muda e a situacao antiga se apaga; o fim do turno deriva dela.
          const meta = { ...reviewFlagsOf("to_review"), situation: null };
          if (!(await store.conversations.update(conversationId, { meta }, userId))) {
            throw new Error(`Conversation not found: ${conversationId}`);
          }
          return SENT_TO_REVIEW_MESSAGE;
        }),
      ),
  };

  return { name: CONVERSATION_ACTIONS_CAPABILITY, tools: [setProject, sendToReview], instruction: INSTRUCTION };
}
