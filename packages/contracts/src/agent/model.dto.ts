/**
 * O modo modelo do chat (ADR 0019): a mensagem vai direto a um modelo escolhido pelo usuario, que usa a agenda pelo
 * MCP. O usuario escolhe o provedor, o modelo e o esforco; o servidor diz quais existem.
 */

/**
 * Os provedores com nome e marca proprios nas telas: a Anthropic, a OpenAI, o OpenRouter e o Claude Code da assinatura
 * (`claude_code`, ADR 0037), que roda o turno inteiro com as ferramentas e os comandos dele.
 */
export type KnownModelProvider = "anthropic" | "openai" | "openrouter" | "claude_code";

/** Quem atende o modelo: um dos conhecidos ou o id de um provedor do catalogo, que e o nome da chave no vault (spec #434). */
export type ModelProvider = KnownModelProvider | (string & {});

/**
 * Os `code` dos erros proprios do modelo (spec #434, #479): o `errorCode` do pedido e o comeco do texto do erro da execucao
 * (`<code>: <texto>`). As telas os transformam num atalho para Configuracoes.
 */
export const MODEL_KEY_MISSING_CODE = "model_key_missing" as const;
export const MODEL_KEY_REFUSED_CODE = "model_key_refused" as const;
export const MODEL_RETIRED_CODE = "model_retired" as const;

/**
 * O `code` da recusa de um pedido de quem ja usou todos os pedidos gratis (spec #436): `403` na criacao, com o corpo
 * `FreeLimitReachedErrorBody`. Nenhuma execucao nem chamada a modelo acontece.
 */
export const FREE_LIMIT_REACHED_CODE = "free_limit_reached" as const;

/**
 * Os outros `code` do uso gratis (spec #436, ADR 0068), os mesmos de `@repo/agents`: o teto de passos de um pedido gratis, o
 * app sem a chave ou o modelo gratis, e o modelo do app que so o administrador usa. Nas execucoes o texto do erro comeca com
 * `<code>: `; as telas os transformam num atalho para Configuracoes → Provedores, como os erros do modelo da pessoa.
 */
export const FREE_STEP_LIMIT_CODE = "free_step_limit" as const;
export const FREE_UNAVAILABLE_CODE = "free_unavailable" as const;
export const ADMIN_ONLY_MODEL_CODE = "admin_only_model" as const;

export interface FreeLimitReachedErrorBody {
  /** O texto para a pessoa. */
  error: string;
  code: typeof FREE_LIMIT_REACHED_CODE;
  used: number;
  limit: number;
}

/**
 * O uso gratis de quem pergunta (spec #436): `GET /api/ai/free-usage`, e o `free` de `ModelOptionsDto`.
 * - `off`: este ambiente nao tem o uso gratis (modelo ou limite nao definidos);
 * - `limited`: o total unico de pedidos da pessoa, `used` gastos de `limit`; `remaining` e zero quando acabou;
 * - `unlimited`: a pessoa administra o app e nao tem limite (papel que o auth diz, nunca o cliente).
 */
export type FreeUsageDto =
  | { status: "off" }
  | { status: "limited"; model: string; used: number; limit: number; remaining: number }
  | { status: "unlimited"; model: string };

/** O provedor que a escolha do uso gratis leva (`ModelSelection.provider`), distinto do OpenRouter com a chave da pessoa. */
export const FREE_PROVIDER_ID = "free" as const;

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
  /**
   * O padrão gravado da pessoa quando ele não dá para usar agora (chave apagada ou recusada, modelo aposentado); `default` é
   * então o primeiro provedor ligado. Quem não pode trocar de provedor em silêncio (spec #434) usa este no lugar.
   */
  unavailableDefault?: ModelSelection;
  /**
   * O uso gratis da pessoa (spec #436), quando o ambiente o tem. O modelo gratis entra em `providers` como o provedor
   * `free` enquanto houver saldo (e sempre, para o administrador); aqui vem o quanto resta, para o seletor mostrar.
   */
  free?: FreeUsageDto;
}

/**
 * `POST /api/requests/model`. Responde `202` com o pedido. O corpo do pedido de chat mais a escolha do modelo; um provedor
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
