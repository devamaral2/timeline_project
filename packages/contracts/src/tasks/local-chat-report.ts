/**
 * O contrato do relato do chat local do desktop com a API (spec #282, ADR 0032). O chat local e a conversa com um programa
 * da maquina da pessoa: a API nao executa nada, so a registra. Quem relata e o desktop, com a sessao do usuario que ja esta
 * no app (sem chave de dispositivo). O relato e um *upsert* pela identidade da conversa (pessoa, programa e sessao, esta no
 * caminho): reenviar e seguro, e o turno que a API ja tem fechado nunca e reaberto.
 */

/**
 * Os programas da maquina da pessoa que o app do computador pode abrir: o Claude, o OpenCode e o Codex. Cada conversa e de um so, do
 * primeiro turno ao ultimo, e dois programas podem repetir o id de sessao.
 */
export type ReportedProgram = "claude" | "opencode" | "codex";

/**
 * Quem responde numa conversa local. `local-model` e so de leitura: as conversas de quando o modelo do computador falava sem o agente. Hoje ele e
 * um provedor do agente (ADR 0107), e a conversa com ele e uma conversa como as outras.
 */
export type LocalProgram = ReportedProgram | "local-model";

/** Numa conversa local, quem respondeu: o programa e, quando se sabe, o modelo (no do computador, e o nome dele na tela). */
export interface LocalResponderDto {
  program: LocalProgram;
  model?: string;
}

/**
 * O status de um turno relatado: os da tabela de transicoes de agente que o Claude Code local usa (ADR 0023 e 0032).
 * `preparing` e o processo ou o hook de worktree subindo; `waiting`, uma permissao, pergunta ou plano a espera da pessoa;
 * `cancelled`, o Esc; `interrupted`, o processo que morreu ou o app que fechou com o turno aberto.
 */
export type LocalChatTurnStatus = "preparing" | "running" | "waiting" | "completed" | "failed" | "cancelled" | "interrupted";

/** Um item do rastro do turno: a ferramenta e um resumo curto do que ela fez (nunca a saida inteira). */
export interface LocalChatTraceItem {
  tool: string;
  summary?: string;
}

/** O uso do turno, quando o Claude Code o informa. */
export interface LocalChatUsage {
  inputTokens?: number;
  outputTokens?: number;
  costUsd?: number;
}

/** Um turno da conversa local: a mensagem da pessoa e o que o programa fez com ela. */
export interface LocalChatTurnReport {
  /** Estavel por turno (o desktop o escolhe): e a chave do *upsert*, entao reenviar nao duplica o turno. */
  id: string;
  message: string;
  status: LocalChatTurnStatus;
  /**
   * A resposta de texto do programa. Num turno aberto (`running`) e o texto ate agora, o
   * rascunho que o web mostra aos poucos; o fim a grava como a resposta.
   */
  answer?: string;
  /** O rastro resumido; so e gravado quando o turno termina. */
  trace?: LocalChatTraceItem[];
  /** O modelo que valeu no turno, como o programa o chama. */
  model?: string;
  effort?: string;
  usage?: LocalChatUsage;
  /** ISO 8601. */
  startedAt?: string;
  /** ISO 8601; ausente num turno final vale a hora do relato. */
  finishedAt?: string;
}

/**
 * `PUT /api/requests/local/:sessionId`. A primeira chamada cria a tarefa `chat` (rota `local`) no projeto `projectId`
 * (obrigatorio so nela); as seguintes acrescentam turnos e substituem o estado do turno aberto. O turno que ja esta
 * fechado na API e ignorado, e um turno que nao vem no corpo nunca e apagado.
 */
export interface LocalChatReport {
  /** Que programa da maquina respondeu: parte da identidade da conversa, com a pessoa e a sessao. */
  program: ReportedProgram;
  /** Obrigatorio na primeira chamada; depois e ignorado (mudar o projeto da conversa e outra operacao). */
  projectId?: string;
  /** O titulo curto que o desktop gerou: so vale enquanto o nome da conversa ainda e o por codigo. */
  title?: string;
  turns: LocalChatTurnReport[];
}

/** Como a API ficou com cada turno do corpo: o status que ela guarda, que pode ser mais novo que o relatado. */
export interface LocalChatTurnResult {
  id: string;
  status: LocalChatTurnStatus;
}

export interface LocalChatReportResult {
  /** A tarefa `chat` da conversa: o id publico dela. */
  taskId: string;
  /** `true` so na primeira chamada da conversa, a que criou a tarefa. */
  created: boolean;
  turns: LocalChatTurnResult[];
}
