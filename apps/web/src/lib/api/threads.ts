import type { SetThreadSituationInput, ThreadDetailDto, ThreadPageDto, ThreadSituation } from "@repo/contracts";
import { apiRequest } from "./client-request";

/** Rota que cada funcao desta area chama, no formato do catalogo da API. `route-coverage.test.ts` confere. */
export const threadsRoutes = {
  listThreads: "GET /api/threads",
  getThread: "GET /api/threads/{threadId}",
  setThreadSituation: "PUT /api/threads/{threadId}/situation",
} as const;

/** O filtro da lista: a situacao (`none` nao existe mais: toda thread tem uma), o projeto e a pagina. */
export interface ThreadListFilter {
  situation?: ThreadSituation;
  projectId?: string;
  limit?: number;
  cursor?: string;
}

/** Uma pagina de threads, da atividade mais recente para a mais antiga (ADR 0045). */
export function listThreads(filter: ThreadListFilter = {}): Promise<ThreadPageDto> {
  return apiRequest<ThreadPageDto>("GET", "/api/threads", { query: { situation: filter.situation, projectId: filter.projectId, limit: filter.limit, cursor: filter.cursor } });
}

/** A thread com as execucoes dela, da mais antiga para a mais nova. */
export function getThread(threadId: string): Promise<ThreadDetailDto> {
  return apiRequest<ThreadDetailDto>("GET", `/api/threads/${encodeURIComponent(threadId)}`);
}

/** Decide a thread (Aguardando revisao, Reservadas, Finalizadas); vale a ultima gravacao. 409: e uma tarefa agendada em pe. */
export function setThreadSituation(threadId: string, situation: SetThreadSituationInput["situation"]): Promise<ThreadDetailDto> {
  return apiRequest<ThreadDetailDto>("PUT", `/api/threads/${encodeURIComponent(threadId)}/situation`, { body: { situation } });
}
