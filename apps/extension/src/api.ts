import type {
  ArtifactDto, CreateTaskInput, DailyReadingInput, DailyReadingResult, ProjectDto, SavedContentMetadata, TagSuggestionDto, TranscriptionRequestInput,
  TranscriptionRequestResult,
} from "@repo/contracts";

/**
 * A extensão fala com o Candeia pela mesma porta do app web: `/api/*` na origem
 * do app, com os cookies de sessão que o navegador já guarda. Ela não vê token
 * nem senha: se a pessoa está com o Candeia aberto neste navegador, está
 * autenticada aqui também.
 */

const TIMEOUT_MS = 30_000;

/** Não há sessão aberta no Candeia neste navegador. */
export class SignedOutError extends Error {
  constructor() {
    super("signed out");
    this.name = "SignedOutError";
  }
}

export class ApiError extends Error {
  constructor(readonly status: number) {
    super(`API ${status}`);
    this.name = "ApiError";
  }
}

export interface SessionUser {
  userId: string;
  name: string;
}

type Fetch = typeof fetch;

function request(fetchImpl: Fetch, url: string, init: RequestInit = {}): Promise<Response> {
  return fetchImpl(url, { ...init, credentials: "include", cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
}

/**
 * Chama a API e, num 401, renova a sessão uma vez (o token de acesso dura 15
 * minutos; o de renovação, dias) e tenta de novo. Um segundo 401 é sessão
 * encerrada.
 */
async function withSession(fetchImpl: Fetch, baseUrl: string, call: () => Promise<Response>): Promise<Response> {
  const first = await call();
  if (first.status !== 401) return first;
  // O web so mexe na sessao por pedido com corpo JSON e origem conhecida: a desta extensao esta na lista dele.
  const refreshed = await request(fetchImpl, `${baseUrl}/api/session/refresh`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  if (!refreshed.ok) throw new SignedOutError();
  const second = await call();
  if (second.status === 401) throw new SignedOutError();
  return second;
}

/** Manda JSON para a API, com a sessão renovada num 401; devolve a resposta ou lança `ApiError`. */
async function sendJson(
  fetchImpl: Fetch,
  method: "POST" | "PATCH",
  baseUrl: string,
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  const response = await withSession(fetchImpl, baseUrl, () =>
    request(fetchImpl, `${baseUrl}${path}`, {
      method,
      headers: { "content-type": "application/json", accept: "application/json", ...headers },
      body: JSON.stringify(body),
    }),
  );
  if (!response.ok) throw new ApiError(response.status);
  return response;
}

async function postJson<Result>(fetchImpl: Fetch, baseUrl: string, path: string, body: unknown, headers?: Record<string, string>): Promise<Result> {
  return (await sendJson(fetchImpl, "POST", baseUrl, path, body, headers)).json() as Promise<Result>;
}

/** `POST /api/tasks/daily-reading`: guarda a página na Leitura diária do dia. */
export function saveReading(baseUrl: string, page: DailyReadingInput, fetchImpl: Fetch = fetch): Promise<DailyReadingResult> {
  return postJson(fetchImpl, baseUrl, "/api/tasks/daily-reading", page);
}

/**
 * `POST /api/tasks/transcription-requests`: pede a transcrição de um vídeo do
 * YouTube. O pedido nasce na hora, na fila do serviço local, e o artefato do
 * vídeo entra na Leitura diária do dia.
 */
export function requestTranscription(
  baseUrl: string,
  video: TranscriptionRequestInput,
  fetchImpl: Fetch = fetch,
): Promise<TranscriptionRequestResult> {
  return postJson(fetchImpl, baseUrl, "/api/tasks/transcription-requests", video);
}

/** `POST /api/tasks`: a tarefa própria do artefato. A mesma `key` nunca cria duas. */
export function createTask(baseUrl: string, task: CreateTaskInput, key: string, fetchImpl: Fetch = fetch): Promise<{ taskId: string }> {
  return postJson(fetchImpl, baseUrl, "/api/tasks", task, { "idempotency-key": key });
}

async function getJson<Result>(fetchImpl: Fetch, baseUrl: string, path: string): Promise<Result> {
  const response = await withSession(fetchImpl, baseUrl, () => request(fetchImpl, `${baseUrl}${path}`));
  if (!response.ok) throw new ApiError(response.status);
  return (await response.json()) as Result;
}

/** O que a aba muda num artefato já guardado. */
export interface SavedChanges {
  /** Ausente, o artefato fica com o nome que tem. */
  name?: string;
  tags: string[];
  metadata: SavedContentMetadata;
}

/**
 * `PATCH /api/artifacts/:id`: troca o nome, as tags e os metadados de um artefato guardado, sem mexer no texto: o do vídeo é a
 * transcrição, que só o pedido refaz. `false` quando o artefato não existe mais.
 */
export async function editSaved(baseUrl: string, artifactId: string, changes: SavedChanges, fetchImpl: Fetch = fetch): Promise<boolean> {
  const path = `/api/artifacts/${encodeURIComponent(artifactId)}`;
  let artifact: ArtifactDto;
  try {
    artifact = await getJson<ArtifactDto>(fetchImpl, baseUrl, path);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return false;
    throw error;
  }
  const { metadata, ...rest } = changes;
  // A pessoa pode ter mudado o tipo no app; só estes dois têm metadados.
  const withMetadata = artifact.type === "web_page" || artifact.type === "youtube_transcript"
    ? { type: artifact.type, data: { body: artifact.data.body, metadata } }
    : {};
  await sendJson(fetchImpl, "PATCH", baseUrl, path, { ...rest, ...withMetadata, expectedRevision: artifact.revision });
  return true;
}

/** `GET /api/tags`: as tags da pessoa que começam com o texto. */
export function suggestTags(baseUrl: string, query: string, fetchImpl: Fetch = fetch): Promise<TagSuggestionDto[]> {
  return getJson(fetchImpl, baseUrl, `/api/tags?${new URLSearchParams({ query, limit: "12" })}`);
}

/** `GET /api/projects`: o padrão (`diario`) primeiro e os outros por nome. */
export function listProjects(baseUrl: string, fetchImpl: Fetch = fetch): Promise<ProjectDto[]> {
  return getJson(fetchImpl, baseUrl, "/api/projects");
}

/** Quem está com a sessão aberta, ou `null` sem sessão. */
export async function currentUser(baseUrl: string, fetchImpl: Fetch = fetch): Promise<SessionUser | null> {
  try {
    const response = await withSession(fetchImpl, baseUrl, () => request(fetchImpl, `${baseUrl}/api/session`));
    if (!response.ok) throw new ApiError(response.status);
    const user = (await response.json()) as Partial<SessionUser>;
    return typeof user.userId === "string" ? { userId: user.userId, name: typeof user.name === "string" ? user.name : "" } : null;
  } catch (error) {
    if (error instanceof SignedOutError) return null;
    throw error;
  }
}
