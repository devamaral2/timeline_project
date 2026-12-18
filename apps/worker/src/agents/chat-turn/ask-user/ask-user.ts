import type { AgentCapability, AnyAgentTool } from "@repo/agents";
import type { AgentRun, AgentsStore } from "@repo/agents/store";

export const ASK_USER_CAPABILITY = "ask-user";
export const ASK_USER_TOOL = "ask_user";
/** A chave de `agent_runs.meta` em que a pergunta fica guardada: `{ question, toolCallId }`. */
export const ASK_USER_META_KEY = "askUser";

/** O que a ferramenta devolve ao modelo: o turno acabou, nao ha mais o que escrever. */
export const ASKED_MESSAGE = "A pergunta foi enviada ao usuário e o turno terminou. Não escreva mais nada neste turno.";

const QUESTION_MAX = 2000;

const INSTRUCTION = [
  `Tool ${ASK_USER_TOOL}: when you cannot go on without an answer from the owner (a missing detail, a choice between options, a confirmation before something that cannot be undone), call it with the question and nothing else in that turn. The turn ends right there and the question is what the owner reads; the next message of the owner is the answer, and you continue from it.`,
  `Ask ONE short question, in the owner's language, with the options inline when there are few ("Em qual projeto: Casa ou Trabalho?"). Do not use it to chat, to report what you did or to ask for permission you do not need: if you can act with a reasonable assumption, act and say the assumption. Never call it together with other tools.`,
].join("\n");

export interface AskUserOptions {
  /** O `agents.db`: a pergunta fica nos metadados da execucao. */
  store: Pick<AgentsStore, "runs">;
  /** O turno que pergunta: o usuario e a conversa saem dele, nunca de um argumento do modelo. */
  run: Pick<AgentRun, "id" | "userId" | "conversationId">;
}

function questionArgument(params: unknown): string {
  const value = (params as { question?: unknown } | null | undefined)?.question;
  const question = typeof value === "string" ? value.trim() : "";
  if (question === "") throw new Error('The argument "question" is required: the question for the owner, as it should be read');
  if (question.length > QUESTION_MAX) throw new Error(`The argument "question" is longer than ${QUESTION_MAX} characters`);
  return question;
}

/** A pergunta que o turno fez, ou `undefined` se ele nao perguntou. E o que o handler le para deixar a execucao Aguardando resposta. */
export async function askedQuestion(store: Pick<AgentsStore, "runs">, run: Pick<AgentRun, "id" | "userId">): Promise<string | undefined> {
  const asked = (await store.runs.get(run.id, run.userId))?.meta[ASK_USER_META_KEY] as { question?: unknown } | undefined;
  return typeof asked?.question === "string" && asked.question !== "" ? asked.question : undefined;
}

/**
 * Guarda a pergunta do `ask_user` em `run.meta`, quando ela vem do servico do agente (a ferramenta de la nao tem o `agents.db`).
 * A primeira pergunta vale: a repeticao da mesma chamada, na retomada, nao a troca.
 */
export async function recordAskedQuestion(
  store: Pick<AgentsStore, "runs">,
  run: Pick<AgentRun, "id" | "userId">,
  question: string,
  toolCallId: string,
): Promise<void> {
  if ((await askedQuestion(store, run)) !== undefined) return;
  await store.runs.setMeta(run.id, { [ASK_USER_META_KEY]: { question, toolCallId } }, { userId: run.userId });
}

/**
 * `ask_user` (ADR 0046): o agente do chat para numa pergunta. A ferramenta guarda a pergunta em `run.meta` e pede ao laco que pare
 * (`terminate`); o worker fecha o turno com a pergunta como resposta e a execucao fica Aguardando resposta, em vez de adivinhar
 * pelo texto que o agente perguntou. So o turno de uma conversa a tem (a mensagem seguinte da pessoa e a resposta): execucao sem
 * conversa nao tem capability (`undefined`), e os outros tipos de execucao nunca a montam.
 *
 * Uma pergunta por turno: a primeira vale, a repeticao da mesma chamada (retomada) e a segunda chamada nao a trocam.
 */
export function createAskUserCapability(options: AskUserOptions): AgentCapability | undefined {
  const { store, run } = options;
  if (!run.conversationId) return undefined;

  const askUser: AnyAgentTool = {
    name: ASK_USER_TOOL,
    label: "Ask the user",
    description:
      "Ends this turn with a question for the owner, who answers in the next message. Pass the question as it should be read. Call it alone, only when you cannot go on without the answer.",
    parameters: {
      type: "object",
      properties: { question: { type: "string", description: "The question for the owner, one short sentence, in the owner's language." } },
      required: ["question"],
    },
    execute: async (toolCallId, params) => {
      const question = questionArgument(params);
      const stored = (await store.runs.get(run.id, run.userId))?.meta[ASK_USER_META_KEY];
      if (!stored) await store.runs.setMeta(run.id, { [ASK_USER_META_KEY]: { question, toolCallId } }, { userId: run.userId });
      return { content: [{ type: "text" as const, text: ASKED_MESSAGE }], details: null, terminate: true };
    },
  };

  return { name: ASK_USER_CAPABILITY, tools: [askUser], instruction: INSTRUCTION };
}
