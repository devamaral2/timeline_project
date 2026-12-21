import type { McpConfig } from "./config";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/**
 * A execucao do agente geral que chama (ADR 0053): quem o token por execucao afirma, mais a chave da chamada de ferramenta
 * em curso (`idempotency-key: <runId>:<toolCallId>`, posta pelo worker a cada chamada).
 */
export interface RunCaller {
  userId: string;
  runId: string;
  /** O projeto da execucao: o padrao do que ela cria sem dizer um. */
  projectId?: string;
  idempotencyKey?: string;
}

/**
 * Fala com a API. Com a chave de acesso de uma pessoa ou o token por execucao do auth, pelo auth e com a mesma credencial: e
 * ele que diz quem e e qual execucao escreve, e o MCP nao manda identidade nenhuma. Com o `MCP_TOKEN` e com o token que o
 * worker assina (ADR 0053), direto e como o gateway de autenticacao falaria: a identidade vai nos cabecalhos `x-auth-*`, a do
 * dono ou a do usuario da execucao que o token afirma. Nenhuma ferramenta escolhe o usuario.
 */
export class ApiClient {
  constructor(
    private readonly config: Pick<McpConfig, "API_SERVICE_URL" | "AUTH_SERVICE_URL" | "AUTH_INTERNAL_SERVICE_KEY" | "MCP_OWNER_USER_ID">,
    private readonly fetchImpl: typeof fetch = fetch,
    /** Cabecalhos a mais em toda chamada: quem e o modelo que esta usando as ferramentas. */
    private readonly extraHeaders: Readonly<Record<string, string>> = {},
    /** Presente quando quem chama e uma execucao do agente geral. */
    readonly run?: RunCaller,
    /** A credencial que vai adiante, pelo auth: a chave de acesso da pessoa ou o token por execucao do auth. */
    private readonly relayed?: string,
  ) {}

  /** O mesmo cliente, repassando a API o modelo que o chamador do MCP declarou e, quando e uma execucao, quem ela e. */
  forCaller(headers: Readonly<Record<string, string | string[] | undefined>>, run?: RunCaller, relayed?: string): ApiClient {
    const forwarded: Record<string, string> = {};
    for (const name of ["x-braid-model-provider", "x-braid-model"]) {
      const value = headers[name];
      if (typeof value === "string" && value) forwarded[name] = value;
    }
    return new ApiClient(this.config, this.fetchImpl, forwarded, run, relayed);
  }

  async post<T>(path: string, body: unknown, idempotencyKey?: string): Promise<T> {
    return this.request<T>("POST", path, { body, idempotencyKey });
  }

  /**
   * Edicao com `expectedRevision` no corpo. Do dono, repetir a chamada falha por revisao e nao precisa de chave; a execucao do
   * servico manda a chave da chamada, e a API a repete como o primeiro resultado (a rota e idempotente).
   */
  async patch(path: string, body: unknown): Promise<{ ok: true }> {
    await this.request<undefined>("PATCH", path, { body });
    return { ok: true };
  }

  /** Grava o valor do recurso e devolve a resposta da API: repetir a mesma chamada deixa tudo como esta. */
  async put<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>("PUT", path, { body });
  }

  async get<T>(path: string, query: Record<string, string | number | undefined> = {}): Promise<T> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) search.set(key, String(value));
    }
    const suffix = search.size > 0 ? `?${search.toString()}` : "";
    return this.request<T>("GET", `${path}${suffix}`, {});
  }

  private identity(): Record<string, string> {
    if (this.relayed) return { authorization: `Bearer ${this.relayed}` };
    return { "x-auth-gateway-key": this.config.AUTH_INTERNAL_SERVICE_KEY, "x-auth-user-id": this.run?.userId ?? this.config.MCP_OWNER_USER_ID };
  }

  private async request<T>(
    method: "GET" | "POST" | "PUT" | "PATCH",
    path: string,
    options: { body?: unknown; idempotencyKey?: string },
  ): Promise<T> {
    const headers: Record<string, string> = {
      ...this.extraHeaders,
      ...this.identity(),
      // Quem pede e a ferramenta de um agente, nao a tela.
      "x-braid-via": "mcp",
      accept: "application/json",
    };
    if (options.body !== undefined) headers["content-type"] = "application/json";
    // A chave da chamada de ferramenta da execucao vale mais que a que o modelo escreveu; a leitura nao leva chave.
    const key = this.run?.idempotencyKey ?? options.idempotencyKey;
    if (key && method !== "GET") headers["idempotency-key"] = key;
    // Pelo auth a execucao sai do token: o que o MCP dissesse seria descartado.
    if (this.run && !this.relayed) headers["x-braid-run-id"] = this.run.runId;

    const base = this.relayed ? this.config.AUTH_SERVICE_URL : this.config.API_SERVICE_URL;
    const response = await this.fetchImpl(`${base}${path}`, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: AbortSignal.timeout(30_000),
    });
    const text = await response.text();
    if (!response.ok) {
      const message = describeFailure(response.status, text);
      // A mensagem vai ao modelo: mesmo que a resposta repita a credencial, ela nao vai junto.
      throw new ApiError(response.status, this.relayed ? message.replaceAll(this.relayed, "[credencial]") : message);
    }
    return (text ? JSON.parse(text) : undefined) as T;
  }
}

/** A mensagem da API volta ao modelo para ele corrigir a chamada; nunca inclui cabecalhos ou chaves. */
function describeFailure(status: number, text: string): string {
  try {
    // A API responde `{ error }`; `message` e o formato antigo.
    const parsed = JSON.parse(text) as { error?: string; message?: string | string[] };
    const message = Array.isArray(parsed.message) ? parsed.message.join("; ") : (parsed.error ?? parsed.message);
    if (message) return `API ${status}: ${message}`;
  } catch {
    // Corpo que nao e JSON: cai na mensagem generica.
  }
  return `API ${status}`;
}
