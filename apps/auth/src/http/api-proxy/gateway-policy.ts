/**
 * A policy do proxy Auth -> API, sem framework. O caminho chega sem query,
 * como no `request.path` do Express: só o recurso e a ação interessam aqui.
 */
export function policyFor(method: string, path: string): {
  resource: "task" | "tag" | "artifact" | "recurrence" | "agent";
  action: "read" | "create" | "update" | "delete" | "execute";
} {
  // O projeto organiza as tarefas (ADR 0022): ler, criar e editar projeto pedem as mesmas permissoes de tarefa.
  const resource = path.startsWith("/api/tasks") || path === "/api/projects" || path.startsWith("/api/projects/") ? "task"
    : path.startsWith("/api/tags") ? "tag"
    : path.startsWith("/api/artifacts") ? "artifact"
    : path.startsWith("/api/recurrences") ? "recurrence"
    : path.startsWith("/api/computer") || path.startsWith("/api/ai") || path.startsWith("/api/requests") || path.startsWith("/api/agent-runs") || path.startsWith("/api/threads") || path.startsWith("/api/external-writes") ? "agent"
    : null;
  if (!resource) throw new Error(`No gateway policy for ${path}`);
  const action = method === "GET" ? "read"
    : method === "POST" ? (resource === "agent" ? "execute" : "create")
    : method === "PATCH" || method === "PUT" ? "update"
    : method === "DELETE" ? "delete"
    : null;
  if (!action) throw new Error(`No gateway policy for ${method} ${path}`);
  return { resource, action };
}

/**
 * As permissoes que o pedido pede, todas. O lote do agente cria e altera numa chamada so, entao pede as duas; a busca de
 * lugares serve a escrever tarefa e pede a leitura dela. O resto pede uma.
 */
export function policiesFor(method: string, path: string): ReturnType<typeof policyFor>[] {
  const route = path.replace(/\/$/, "");
  if (route === "/api/agent/changes" && method === "POST") {
    return [{ resource: "task", action: "create" }, { resource: "task", action: "update" }];
  }
  if (route === "/api/places" && method === "GET") return [{ resource: "task", action: "read" }];
  return [policyFor(method, path)];
}

export type SharedReadResource = "task" | "artifact";

/** Um id num segmento do caminho: sem barra, barra invertida, ponto nem escape. */
const ID = "[A-Za-z0-9_-]+";

/**
 * Tudo o que o visitante com o link da agenda pode ler (ADR 0027). A lista e fechada: rota nova nasce fechada para ele.
 * Conversas (`/api/requests`), threads (`/api/threads`), configuracao do agente (`/api/ai`) e `/api/places` (servico externo) ficam de fora.
 * Recorrencias, tags e projetos ja chegam dentro das tarefas e dos artefatos: as rotas deles so servem a edicao.
 * A excecao e o catalogo da marca do projeto (ADR 0034), sem dado de usuario, de que o visitante precisa para desenha-la.
 */
const SHARED_READ_PATHS: readonly { pattern: RegExp; resource: SharedReadResource }[] = [
  { pattern: new RegExp(`^/api/tasks(?:/${ID})?$`), resource: "task" },
  { pattern: new RegExp(`^/api/artifacts(?:/${ID})?$`), resource: "artifact" },
  { pattern: /^\/api\/projects\/mark-catalog$/, resource: "task" },
];

/**
 * A policy do visitante, ou `null` quando o pedido nao e uma leitura liberada. O caminho precisa ser o ja normalizado,
 * o mesmo que o encaminhamento vai pedir a API.
 */
export function sharedReadResourceFor(method: string, path: string): SharedReadResource | null {
  if (method !== "GET") return null;
  return SHARED_READ_PATHS.find((entry) => entry.pattern.test(path))?.resource ?? null;
}
