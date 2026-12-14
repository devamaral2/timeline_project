import {
  ACCEPT_AWAITING_USER_QUERY,
  ACCEPT_AWAITING_USER_VALUE,
  type AgentRunDto,
  legacyAgentRun,
} from "@repo/contracts";

type RunQuery = Readonly<Record<string, string | string[] | undefined>>;

/**
 * As rotas de execucao (`/api/agent-runs`, `/api/agent-runs/:id` e `PUT .../situation`) falam com dois tipos de cliente: o
 * publicado (Android e desktop), que so conhece cinco status, e o novo, que manda `?acceptStatus=awaiting_user` (ADR 0046).
 * Sem o aviso, Aguardando resposta sai como Concluida com a fase `waiting` (`legacyAgentRun`). E o unico lugar que explica o
 * parametro: as tres rotas so chamam esta funcao com o `query` da requisicao. O catalogo (`ApiRouteOperation`) nao declara
 * parametros de consulta, entao ele nao e registrado la.
 */
export function runForClient<T extends Pick<AgentRunDto, "status" | "phase">>(run: T, query: RunQuery): T {
  return query[ACCEPT_AWAITING_USER_QUERY] === ACCEPT_AWAITING_USER_VALUE ? run : legacyAgentRun(run);
}
