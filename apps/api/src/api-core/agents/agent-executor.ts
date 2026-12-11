import type { ModelSelection } from "@repo/contracts";
import type { AgentProfile } from "./agent-profile";

/**
 * O executor de agente (spec #321, ADR 0038): o unico lugar que conhece o pi. Os workers de turno e de execucao
 * entregam um perfil, um dono, a tarefa e o prompt, e recebem de volta a resposta, o que o agente tocou, o uso e o
 * status. O que acontece no meio (a sessao, o laco de ferramentas, o modelo) nao sai daqui.
 */

/** De quem e o pedido: as ferramentas agem com a identidade dele, e so enxergam as linhas dele. */
export interface AgentOwner {
  userId: string;
}

/**
 * A tarefa por tras da execucao.
 * - `id`: a tarefa dona da sessao do pi (a conversa, a tarefa agendada ou o pedido solto): as entradas `session` moram nela.
 * - `requestId` e `stepId`: o pedido e o passo a que as ferramentas de escrita ligam o que gravam (`creates`, `updates`).
 * - `now`: o instante do pedido, o "agora" de que as ferramentas e o prompt partem.
 */
export interface AgentTask {
  id: string;
  requestId: string;
  stepId: string;
  now: Date;
  /** O turno da conversa que pediu: uma ferramenta que cria algo repetido devolve o que o turno ja criou. */
  turnId?: string;
  /** A execucao e de uma tarefa agendada: ela nao cria outra (ADR 0036). */
  scheduledRun?: boolean;
}

/** Uma entidade que uma ferramenta de escrita gravou. */
export interface TouchedEntity {
  kind: "task" | "artifact";
  id: string;
  operation: "create" | "update" | "delete";
}

/** O que a sessao gastou: tokens, idas ao modelo e custo em dolares. */
export interface AgentUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** Quantas vezes o agente foi ao modelo. */
  modelCalls: number;
  costUsd: number;
}

/**
 * O que o rastro do chat mostra enquanto o agente trabalha: o raciocinio, a ferramenta em uso e o fim dela. O worker
 * os traduz para o `AgentTraceDto`; aqui so ha fatos, sem texto de tela.
 */
export type AgentTraceEvent =
  | { type: "thinking"; text: string }
  | { type: "tool_start"; callId: string; tool: string }
  | { type: "tool_end"; callId: string; tool: string; failed: boolean }
  | { type: "compaction" };

/** Por que um agente nao terminou: o `message` e para o log, nunca para a tela. */
export type AgentFailureCode =
  /** Nenhum provedor com chave para o modelo escolhido ou o padrao do perfil. */
  | "unavailable"
  /** Mais idas ao modelo que o teto do perfil. */
  | "model_calls"
  /** Passou do teto de tempo do perfil. */
  | "timeout"
  /** Passou do teto de custo do perfil. */
  | "cost"
  /** O provedor respondeu com erro. */
  | "provider"
  | "error";

export type AgentRunStatus = "completed" | "failed" | "cancelled";

export interface AgentRunInput {
  profile: AgentProfile;
  owner: AgentOwner;
  task: AgentTask;
  /** A mensagem do turno, com o que muda a cada pedido (lista curta, projetos, data, hora e fuso). */
  prompt: string;
  /** A escolha da pessoa: vira o modelo e o esforco da sessao. Sem ela vale o padrao do perfil. */
  selection?: ModelSelection;
  /** Os ids que o agente ja pode alterar sem consultar: a lista curta que foi no prompt. */
  knownIds?: readonly string[];
  /**
   * A execucao e a retomada de uma que o worker deixou no meio (a sessao ja tem o que ela fez). Uma chamada de ferramenta
   * que ficou sem resultado na sessao e repetida com o id original antes do prompt, e a de escrita que ja gravou devolve o
   * resultado de antes, sem gravar de novo.
   */
  resume?: boolean;
  /** O teto de tempo desta execucao, em ms; sem ele vale o `timeoutMs` do perfil. O worker o escolhe (chat ou agendada) e desconta o que uma retomada ja gastou. */
  timeoutMs?: number;
  /** Execucao de uma chamada so (a estimativa de um alimento): sem historico e sem gravar a sessao. */
  ephemeral?: boolean;
  signal?: AbortSignal;
  onTrace?: (event: AgentTraceEvent) => void;
}

export interface AgentRunResult {
  status: AgentRunStatus;
  /** A ultima resposta de texto do agente; vazia quando ele so chamou ferramentas ou nao terminou. */
  response: string;
  touched: TouchedEntity[];
  /** As paginas que o agente leu nesta execucao (`fetch_page`): as fontes que a resposta cita. */
  sources?: string[];
  usage: AgentUsage;
  failure?: { code: AgentFailureCode; message: string };
}

export interface AgentExecutor {
  run(input: AgentRunInput): Promise<AgentRunResult>;
}

export function emptyUsage(): AgentUsage {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, modelCalls: 0, costUsd: 0 };
}
