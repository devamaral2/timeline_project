import type { ProjectRef, ReviewChoice } from "../../domain";
import type { ProjectQuery } from "../../domain/ports";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";

/**
 * O que a rota por passos faz sozinha com a propria conversa (ADR 0026): pô-la num projeto e mandá-la para revisao, a
 * pedido da pessoa no chat. Sem Hermes e sem MCP: chama na propria API os casos de uso que as ferramentas
 * `set_conversation_project` e `send_conversation_to_review` tambem chamam. Cada metodo devolve a frase que vira a
 * resposta do turno.
 */
export interface ConversationActions {
  /** Poe a conversa no projeto que a pessoa disse na mensagem; se nao achar, a frase diz quais existem. */
  setProject(conversationId: string, userId: string, message: string): Promise<string>;
  /** Desliga Revisada e Guardada da conversa: ela fica para revisar. */
  sendToReview(conversationId: string, userId: string): Promise<string>;
}

/** Caixa, acento e espacos nao diferenciam o que a pessoa disse do nome de um projeto. */
function folded(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/** O que a pessoa escreveu depois de "projeto", sem a pontuacao do fim nem o "por favor". */
function afterProjectWord(message: string): string | undefined {
  const tail = /(?:^|[^\p{L}\p{N}])projeto[s]?\s+([\s\S]+)$/iu.exec(message)?.[1];
  const cleaned = tail?.replace(/[\s.,;:!?]*(?:por favor)?[\s.,;:!?]*$/iu, "").trim();
  return cleaned || undefined;
}

/**
 * O projeto que a pessoa disse, no formato que o caso de uso aceita (o nome). Procura, no texto depois de "projeto"
 * (ou no texto inteiro, sem a palavra), o nome de um projeto do catalogo, so como palavra inteira e o mais longo
 * primeiro. Sem nome do catalogo, devolve o que ela escreveu depois de "projeto" (o caso de uso responde que nao
 * achou e quais existem) ou, sem isso, o texto todo.
 */
export function projectSpokenIn(message: string, names: readonly string[]): string {
  const tail = afterProjectWord(message);
  const region = folded(tail ?? message);
  const found = [...names]
    .sort((left, right) => right.length - left.length)
    .find((name) => {
      const wanted = folded(name).trim();
      return wanted !== "" && new RegExp(`(?:^|[^\\p{L}\\p{N}])${wanted.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u").test(region);
    });
  return found ?? tail ?? message.trim();
}

interface Execute<Input, Output> {
  execute(input: Input, actor: AuthenticatedUser): Promise<Output>;
}

/** As acoes da conversa sobre os casos de uso das rotas `.../project` e `.../skip-review`. */
export class ConversationActionsFromUseCases implements ConversationActions {
  constructor(
    private readonly project: Execute<{ conversationId: string; project: string }, { message: string }>,
    private readonly review: Execute<{ conversationId: string; choice: ReviewChoice }, { message: string }>,
    private readonly projects: Pick<ProjectQuery, "list">,
  ) {}

  async setProject(conversationId: string, userId: string, message: string): Promise<string> {
    const catalog: ProjectRef[] = await this.projects.list(userId);
    const spoken = projectSpokenIn(message, catalog.map((project) => project.name));
    return (await this.project.execute({ conversationId, project: spoken }, { userId })).message;
  }

  async sendToReview(conversationId: string, userId: string): Promise<string> {
    return (await this.review.execute({ conversationId, choice: "to_review" }, { userId })).message;
  }
}
