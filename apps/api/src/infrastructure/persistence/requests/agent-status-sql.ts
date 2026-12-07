import {
  agentStatusesBefore,
  IN_PROGRESS_AGENT_STATUSES,
  KINDS_WITHOUT_SITUATION,
  OPEN_AGENT_STATUSES,
  REVIEW_SITUATION_ON_CLOSE,
  REVIEW_SITUATION_WHEN_BOOKMARKED,
  REVIEW_SITUATION_WHEN_SKIPPED,
  STOPPABLE_RUNNING_STATUS,
  STOPPED_BEFORE_RUNNING,
  STOPPED_FROM_RUNNING,
  SUCCESS_AGENT_STATUSES,
} from "../../../domain/agent-status";
import type { AgentTaskStatus } from "../../../domain/sets";
import { sqlList } from "../database/schema/sets";
import { sql, type SqlFragment } from "@repo/sqlite";

/**
 * O SQL dos grupos e das politicas de status de agente, montado num lugar so. O store de pedidos e o pedido de
 * transcricao do servico local fecham tarefas de agente por aqui, para nenhum dos dois ter lista nem politica propria.
 */

/** Ainda nao terminou: pode ser cancelado. */
export const OPEN_REQUEST = sql`(${sqlList(OPEN_AGENT_STATUSES)})`;
/** Aberto e andando sozinho, esperar a transcricao incluida. */
export const IN_PROGRESS = sql`(${sqlList(IN_PROGRESS_AGENT_STATUSES)})`;
/** De onde a tabela de transicoes deixa chegar a `to`: a guarda de toda gravacao de status. */
export const before = (to: AgentTaskStatus) => sql`(${sqlList(agentStatusesBefore(to))})`;
/** Cancelar o que ainda nao comecou deixa `cancelled`; cancelar o que estava `running` deixa `interrupted`. */
export const stoppedStatus = (column: string) =>
  sql`CASE WHEN ${sql.raw(column)} = ${sqlList([STOPPABLE_RUNNING_STATUS])} THEN ${sqlList([STOPPED_FROM_RUNNING])} ELSE ${sqlList([STOPPED_BEFORE_RUNNING])} END`;
export const STOPPED_STATUS = stoppedStatus("status");
export const STOPPED_STATUS_OF_STEP = stoppedStatus("s.status");
/**
 * O fechamento do pedido grava a situacao junto com o status final (a politica de revisao esta em `agent-status`), menos
 * nas tarefas que nunca tem situacao: o passo, a tarefa e a execucao agendadas e o conteudo guardado. A conversa de chat
 * guardada (`data.bookmarked`) fecha `bookmarked` em qualquer fim; com "Pular revisao" ligada (`data.skipReview`,
 * ligada quando ausente) fecha `reviewed` so quando o turno terminou bem; falha, interrupcao e cancelamento fecham
 * `to_review`. `status` e o status que a mesma gravacao deixa no pedido.
 *
 * E a mesma regra de `situationOnClose` (`domain/agent-status.ts`), em SQL; `agent-status-sql.integration.test.ts` prova
 * que as duas concordam.
 */
export const onCloseSituation = (status: SqlFragment) => sql`CASE
  WHEN kind IN (${sqlList(KINDS_WITHOUT_SITUATION)}) THEN NULL
  WHEN kind = 'chat' AND COALESCE(data->>'bookmarked', 0) <> 0 THEN ${REVIEW_SITUATION_WHEN_BOOKMARKED}
  WHEN kind = 'chat' AND ${status} IN (${sqlList(SUCCESS_AGENT_STATUSES)}) AND COALESCE(data->>'skipReview', 1) <> 0 THEN ${REVIEW_SITUATION_WHEN_SKIPPED}
  ELSE ${REVIEW_SITUATION_ON_CLOSE} END`;
