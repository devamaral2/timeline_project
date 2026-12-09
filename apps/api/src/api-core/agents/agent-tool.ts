import type { ModelProvider } from "@repo/contracts";
import type { z } from "zod";
import type { MailAttachment } from "../email/mailbox";
import type { AgentOwner, AgentTask, TouchedEntity } from "./agent-executor";

/**
 * O catalogo de ferramentas (spec #321, ADR 0038): cada ferramenta e definida uma vez, com o schema e o handler, e chama
 * direto os casos de uso da API com a identidade do dono do pedido, sem HTTP nem MCP. Nada aqui conhece o pi: o executor
 * traduz uma `AgentTool` para a ferramenta da sessao dele.
 */

/** O estado de UMA execucao, compartilhado entre as ferramentas dela. */
export class AgentRunState {
  /** Os ids de entidades que o agente ja viu (a lista curta ou uma consulta desta sessao): so eles podem ser alterados. */
  readonly knownIds = new Set<string>();
  /** O que as ferramentas de escrita gravaram, na ordem. */
  readonly touched: TouchedEntity[] = [];
  /** Os enderecos das paginas que o agente leu (`fetch_page`), na ordem: as fontes que a resposta precisa citar. */
  readonly sources: string[] = [];

  /**
   * Os anexos que `download_attachment` baixou nesta execucao, por referencia (`attachmentRef`). Os bytes ficam aqui, no
   * servidor: o modelo recebe so a referencia, e a ferramenta que le o conteudo (um `.fit`, um texto) a resolve. Uma
   * retomada perde o mapa; a referencia deixa baixar o anexo de novo.
   */
  readonly attachments = new Map<string, MailAttachment>();

  /** Registra uma pagina lida como fonte, uma vez so. */
  cite(url: string): void {
    if (!this.sources.includes(url)) this.sources.push(url);
  }

  constructor(known: readonly string[] = []) {
    for (const id of known) this.knownIds.add(id);
  }

  /** Acrescenta o que um lote gravou, sem repetir uma entidade ja contada. */
  touch(entities: readonly TouchedEntity[]): void {
    for (const entity of entities) {
      if (!this.touched.some((seen) => seen.kind === entity.kind && seen.id === entity.id && seen.operation === entity.operation)) {
        this.touched.push(entity);
      }
    }
  }
}

/** O que uma ferramenta recebe alem dos argumentos. */
export interface AgentToolContext {
  owner: AgentOwner;
  task: AgentTask;
  /** O id da chamada da ferramenta, estavel dentro da sessao. */
  toolCallId: string;
  /**
   * A chave de idempotencia da chamada (`toolCallKey`: o passo e o id da chamada). A ferramenta de escrita grava o
   * resultado dela na transacao da propria escrita (`record`); a repeticao da chamada, depois de uma queda, devolve esse
   * resultado sem gravar de novo, e quem checa e o executor, antes de chamar a ferramenta.
   */
  idempotency: { key: string; record(tx: unknown, result: AgentToolResult): Promise<void> };
  state: AgentRunState;
  /** O provedor e o modelo que estao rodando a sessao: o que o agente escreve leva a assinatura dele. */
  model: { provider: ModelProvider; model: string };
  signal?: AbortSignal;
}

/**
 * O que a ferramenta devolve ao agente: o texto que ele le. `failed` faz o resultado voltar como erro da ferramenta, para
 * ele corrigir e chamar de novo; nada de uma ferramenta que falhou fica gravado.
 */
export interface AgentToolResult {
  text: string;
  failed?: boolean;
  /**
   * Os ids de entidades que o resultado mostrou ao agente. Vao nos `details` do resultado da ferramenta, que o pi grava
   * na sessao: nos turnos seguintes da conversa o agente ainda pode alterar o que consultou antes.
   */
  ids?: string[];
  /** O que a chamada gravou, para a repeticao dela devolver o mesmo (so as ferramentas de escrita). */
  touched?: TouchedEntity[];
  /** A ferramenta ja gravou o resultado no livro, na transacao da escrita (`context.idempotency.record`). */
  recorded?: boolean;
}

export interface AgentTool<Input = unknown> {
  /** O nome que o modelo chama e que os perfis listam. */
  name: string;
  description: string;
  /** Os argumentos: o schema e o contrato com o modelo e a validacao do servidor. */
  input: z.ZodType<Input>;
  /** A ferramenta grava na agenda: os perfis so de leitura a recusam na carga. */
  writes: boolean;
  /**
   * So o dono das integracoes (`AGENT_OWNER_USER_ID`) a tem: o perfil de outra pessoa nasce sem ela, mesmo que a liste
   * (e-mail, WhatsApp, arquivos de perfil e de skill).
   */
  ownerOnly?: boolean;
  execute(input: Input, context: AgentToolContext): Promise<AgentToolResult>;
}

export class UnknownToolError extends Error {
  constructor(readonly tool: string) {
    super(`Ferramenta fora do catalogo: ${tool}`);
    this.name = "UnknownToolError";
  }
}

/** As ferramentas que o servidor conhece, por nome. Um perfil escolhe dai, e so dai. */
export class ToolCatalog {
  private readonly byName = new Map<string, AgentTool>();

  constructor(tools: readonly AgentTool[]) {
    for (const tool of tools) {
      if (this.byName.has(tool.name)) throw new Error(`Ferramenta repetida no catalogo: ${tool.name}`);
      this.byName.set(tool.name, tool);
    }
  }

  names(): string[] {
    return [...this.byName.keys()];
  }

  /** As ferramentas pedidas, na ordem pedida; um nome fora do catalogo derruba a carga do perfil. */
  select(names: readonly string[]): AgentTool[] {
    return names.map((name) => {
      const tool = this.byName.get(name);
      if (!tool) throw new UnknownToolError(name);
      return tool;
    });
  }
}
