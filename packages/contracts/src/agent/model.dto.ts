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
/** O provedor aceita a chave, mas ela esta sem credito ou chegou ao limite de gasto. */
export const MODEL_NO_CREDIT_CODE = "model_no_credit" as const;
/** O modelo parou sem escrever: o pedido encheu o contexto dele, ou a resposta gastou o limite antes do texto. */
export const MODEL_NO_ROOM_CODE = "model_no_room" as const;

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

/** Quanto o modelo pensa, do menor ao maior: os sete niveis do pi (spec #509). Cada modelo aceita uma parte deles. */
export const MODEL_EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

export type ModelEffort = (typeof MODEL_EFFORTS)[number];

/**
 * O nivel que vale num modelo para o nivel pedido: ele mesmo, senao o maior abaixo dele que o modelo aceita, senao o menor.
 * "none" so sai quando e pedido ou quando e o unico. Lista vazia: o modelo nao tem o que escolher e o pedido fica como veio.
 */
export function effectiveEffort(requested: ModelEffort, accepted: readonly ModelEffort[]): ModelEffort {
  if (accepted.length === 0 || accepted.includes(requested)) return requested;
  const ordered = MODEL_EFFORTS.filter((level) => accepted.includes(level));
  const thinking = ordered.filter((level) => level !== "none");
  const lowest = ordered[0] ?? requested;
  if (requested === "none" || thinking.length === 0) return lowest;
  const rank = MODEL_EFFORTS.indexOf(requested);
  const below = thinking.filter((level) => MODEL_EFFORTS.indexOf(level) < rank);
  return below[below.length - 1] ?? thinking[0] ?? lowest;
}

/** O que o usuario escolheu para um pedido. */
export interface ModelSelection {
  provider: ModelProvider;
  /** O id do modelo no provedor (`claude-opus-5-5`, `gpt-6.2-sol`, `google/gemini-4-neon`). */
  model: string;
  effort: ModelEffort;
  /** O Modo rapido e o Ultracode, so onde a conexao os tem (hoje o Claude local); ausentes, desligados. */
  fast?: boolean;
  ultracode?: boolean;
  /**
   * So um provedor que nao coleta dados atende o pedido, onde a conexao deixa exigir isso (hoje o OpenRouter). Ausente, o app nao
   * exige nada, e vale o que a pessoa configurou na conta dela no provedor.
   */
  noDataCollection?: boolean;
}

/** Uma conexao da pessoa para um modelo: por qual provedor, com que id nele e o que ali se pode escolher. */
export interface ModelConnectionDto {
  provider: ModelProvider;
  /** "Anthropic", "OpenRouter", "Claude (local)". */
  name: string;
  /** O id do modelo neste provedor, o `ModelSelection.model` de quem escolhe esta conexao. */
  model: string;
  /** Os niveis que o modelo aceita aqui; vazio quando nao ha o que escolher. */
  efforts: ModelEffort[];
  fast: boolean;
  ultracode: boolean;
  /** Da para exigir, em cada pedido, so quem nao coleta dados (`ModelSelection.noDataCollection`). */
  noDataCollection?: true;
  /** Este é o modelo padrão do provedor, o que um comando de provedor (`/claude`, `/openai`, `/openrouter`) escolhe. */
  providerDefault?: true;
}

/** Um modelo de uma empresa, uma vez so, com as conexoes que a pessoa tem para ele (a primeira e a preferida). */
export interface CompanyModelDto {
  /** Estavel entre leituras, para favoritos: a empresa e o id sem o prefixo do provedor. */
  id: string;
  name: string;
  connections: ModelConnectionDto[];
}

export interface ModelCompanyDto {
  id: string;
  name: string;
  models: CompanyModelDto[];
}

/** Onde esta uma escolha nas opcoes agrupadas (empresa, modelo e conexao); `undefined` quando a pessoa nao a tem. */
export function findChoice(
  companies: readonly ModelCompanyDto[],
  { provider, model }: Pick<ModelSelection, "provider" | "model">,
): { company: ModelCompanyDto; model: CompanyModelDto; connection: ModelConnectionDto } | undefined {
  for (const company of companies) {
    for (const entry of company.models) {
      const connection = entry.connections.find((item) => item.provider === provider && item.model === model);
      if (connection) return { company, model: entry, connection };
    }
  }
  return undefined;
}

/**
 * A escolha como ela vai no pedido: o nivel efetivo e so as chaves que a conexao tem. A escolha guardada continua com o
 * nivel pedido, que volta num modelo que o aceita. Sem a conexao nas opcoes, vai como esta.
 */
export function effectiveSelection(selection: ModelSelection, companies: readonly ModelCompanyDto[]): ModelSelection {
  const connection = findChoice(companies, selection)?.connection;
  if (!connection) return selection;
  return {
    provider: selection.provider,
    model: selection.model,
    effort: effectiveEffort(selection.effort, connection.efforts),
    ...(selection.fast && connection.fast ? { fast: true } : {}),
    ...(selection.ultracode && connection.ultracode ? { ultracode: true } : {}),
    ...(selection.noDataCollection && connection.noDataCollection ? { noDataCollection: true } : {}),
  };
}

export interface ModelOptionDto {
  id: string;
  /** O nome curto que o seletor mostra ("Opus 5.5"). */
  name: string;
}

/**
 * `GET /api/requests/model/options`: os modelos que os provedores ligados oferecem, por empresa, e a escolha padrao.
 * Sem nenhum provedor, responde 404, como `POST /api/requests/model`.
 */
export interface ModelOptionsDto {
  /** Cada modelo uma vez, com as conexoes e o que cada uma aceita (spec #509). */
  companies: ModelCompanyDto[];
  default: ModelSelection;
  /**
   * O padrão gravado da pessoa quando ele não dá para usar agora (chave apagada ou recusada, modelo aposentado); `default` é
   * então o primeiro provedor ligado. Quem não pode trocar de provedor em silêncio (spec #434) usa este no lugar.
   */
  unavailableDefault?: ModelSelection;
  /**
   * O uso gratis da pessoa (spec #436), quando o ambiente o tem. O modelo gratis entra em `companies`, pela conexao
   * `free`, enquanto houver saldo (e sempre, para o administrador); aqui vem o quanto resta, para o seletor mostrar.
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
  /** Como em `StartRequestInput.allowSensitive`. */
  allowSensitive?: boolean;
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
