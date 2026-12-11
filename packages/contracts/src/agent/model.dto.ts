/**
 * O modo modelo do chat (ADR 0019): a mensagem vai direto a um modelo escolhido pelo usuario, que usa a agenda pelo
 * MCP. O usuario escolhe o provedor, o modelo e o esforco; o servidor diz quais existem.
 */

/**
 * Quem atende o modelo: a API da Anthropic, a da OpenAI, o OpenRouter, o OpenCode Go (`opencode_go`, ADR 0038; no pi
 * o provedor se chama `opencode-go`) ou o Claude Code da maquina da API com a assinatura do Claude (`claude_code`,
 * ADR 0037), que roda o turno inteiro com as ferramentas e os comandos dele.
 */
export type ModelProvider = "anthropic" | "openai" | "openrouter" | "claude_code" | "opencode_go";

/** Quanto o modelo pensa: Baixo, Medio, Alto e Maximo. Cada provedor traduz para a propria escala. */
export type ModelEffort = "low" | "medium" | "high" | "max";

/** O que o usuario escolheu para um pedido. */
export interface ModelSelection {
  provider: ModelProvider;
  /** O id do modelo no provedor (`claude-opus-5-5`, `gpt-6.2-sol`, `google/gemini-4-neon`). */
  model: string;
  effort: ModelEffort;
}

export interface ModelOptionDto {
  id: string;
  /** O nome curto que o seletor mostra ("Opus 5.5"). */
  name: string;
}

export interface ModelProviderOptionDto {
  id: ModelProvider;
  /** "Anthropic", "OpenAI", "OpenRouter". */
  name: string;
  models: ModelOptionDto[];
  /** O modelo que o seletor marca ao trocar para este provedor. */
  defaultModel: string;
}

/**
 * `GET /api/requests/model/options`: os provedores com chave neste ambiente, os modelos de cada um e a escolha
 * padrao. Sem nenhum provedor, responde 404, como `POST /api/requests/model`.
 */
export interface ModelOptionsDto {
  providers: ModelProviderOptionDto[];
  efforts: ModelEffort[];
  default: ModelSelection;
}

/**
 * `POST /api/requests/model`. Responde `202` com o pedido. O corpo do Hermes mais a escolha do modelo; um provedor
 * sem chave ou um modelo fora da lista responde 400.
 */
export interface StartModelRequestInput {
  userId: string;
  text: string;
  sessionId?: string;
  clientMessageId: string;
  model: ModelSelection;
  /** O projeto do pedido, como em `StartRequestInput.projectId`. */
  projectId?: string;
}

/** Um comando `/` do Claude Code da assinatura (ADR 0037): nativo dele, ou uma skill/comando do usuario ou de um plugin. */
export interface ClaudeCommandDto {
  /** Sem a barra (`compact`, `code-review`, `design:ux-copy`). */
  name: string;
  description: string;
  /** O que o comando espera depois do nome (`<arquivo>`); vazio quando nao espera nada. */
  argumentHint: string;
  /** Outros nomes que levam ao mesmo comando. */
  aliases?: string[];
  /** `builtin`: do proprio Claude Code; `custom`: skill ou comando do usuario, do projeto ou de um plugin. */
  source: "builtin" | "custom";
}

/**
 * `GET /api/requests/model/claude-code/commands`: os comandos que o Claude Code anuncia, sem os que so funcionam no
 * terminal dele. 404 quando o provedor `claude_code` nao esta ligado neste ambiente.
 */
export interface ClaudeCommandsDto {
  commands: ClaudeCommandDto[];
}
