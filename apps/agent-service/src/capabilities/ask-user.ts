import type { AgentCapability, AnyAgentTool } from "@repo/agents/runtime";

export const ASK_USER_CAPABILITY = "ask-user";
export const ASK_USER_TOOL = "ask_user";

/** O que a ferramenta devolve ao modelo: o turno acabou, nao ha mais o que escrever. */
const ASKED_MESSAGE = "A pergunta foi enviada ao usuário e o turno terminou. Não escreva mais nada neste turno.";

const QUESTION_MAX = 2000;

// O texto e o contrato da ferramenta sao os de `apps/worker/.../ask-user/ask-user.ts` (ADR 0046): o caminho do worker segue
// valendo ate o servico cobrir tudo, e o modelo nao pode notar diferenca entre os dois.
const INSTRUCTION = [
  `Tool ${ASK_USER_TOOL}: when you cannot go on without an answer from the owner (a missing detail, a choice between options, a confirmation before something that cannot be undone), call it with the question and nothing else in that turn. The turn ends right there and the question is what the owner reads; the next message of the owner is the answer, and you continue from it.`,
  `Ask ONE short question, in the owner's language, with the options inline when there are few ("Em qual projeto: Casa ou Trabalho?"). Do not use it to chat, to report what you did or to ask for permission you do not need: if you can act with a reasonable assumption, act and say the assumption. Never call it together with other tools.`,
].join("\n");

export interface AskUserOptions {
  /** A pergunta que o agente fez; o servico a manda ao worker (`awaiting_user`), que a guarda na execucao. */
  onAsk(question: string, toolCallId: string): void;
}

function questionArgument(params: unknown): string {
  const value = (params as { question?: unknown } | null | undefined)?.question;
  const question = typeof value === "string" ? value.trim() : "";
  if (question === "") throw new Error('The argument "question" is required: the question for the owner, as it should be read');
  if (question.length > QUESTION_MAX) throw new Error(`The argument "question" is longer than ${QUESTION_MAX} characters`);
  return question;
}

/**
 * `ask_user` no servico: o servico nao guarda estado, entao a ferramenta so avisa quem a chamou (`onAsk`) e pede ao laco que
 * pare (`terminate`). O worker guarda a pergunta em `run.meta` e a grava como a ultima fala do agente, como no caminho de
 * dentro do worker. Uma pergunta por execucao: a primeira vale.
 */
export function createAskUserCapability(options: AskUserOptions): AgentCapability {
  let asked = false;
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
      if (!asked) {
        asked = true;
        options.onAsk(question, toolCallId);
      }
      return { content: [{ type: "text" as const, text: ASKED_MESSAGE }], details: null, terminate: true };
    },
  };
  return { name: ASK_USER_CAPABILITY, tools: [askUser], instruction: INSTRUCTION };
}
