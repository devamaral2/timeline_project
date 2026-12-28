/**
 * O turno pedido de longe ao computador da pessoa (spec #524, ADR 0093): a pessoa escolhe, no web, um modelo `ready` de um
 * computador ligado e escreve; a API cria a conversa local e o turno aberto (ADR 0032) e entrega a **ordem** ao app do
 * computador, que roda o `llama-server` com aquele modelo e relata o andamento pelo relato de sempre
 * (`PUT /api/requests/local/:sessionId`). A API nunca roda, baixa nem carrega modelo.
 *
 * Tres rotas, todas so da sessao da dona do computador:
 *  - `POST /api/ai/machines/:machineId/turns`: a pessoa envia a mensagem (`MachineTurnInput`, resposta `MachineTurnAccepted`).
 *  - `GET /api/ai/machines/:machineId/orders`: o app espera as ordens (long poll por SSE: acaba na primeira ordem ou em cerca de
 *    `MACHINE_ORDERS_WAIT_SECONDS`). Cada frame `data:` e uma `MachineOrder`. Um app por computador escuta de cada vez.
 *  - `POST /api/ai/machines/:machineId/orders/:orderId/accept`: o app so executa depois de um "sim" (`MachineOrderAcceptance`).
 */
import type { MachineFolderOrder } from "./machine-folders";
import { MACHINE_ID_PATTERN } from "./machines";

/** O id do turno e o do relato (`turn.id`) e, na primeira mensagem, tambem o da sessao no computador: um UUID que o cliente sorteia. */
export const MACHINE_TURN_ID_PATTERN = MACHINE_ID_PATTERN;

/**
 * Quanto uma ordem vale sem o app aceita-la. Passado isto ela nunca mais e entregue nem aceita, e o turno que ela abriu fecha como
 * falho com o motivo dito. Menos que a varredura do chat local (5 min): a pessoa nao espera o que nao vai rodar.
 */
export const MACHINE_ORDER_VALID_SECONDS = 120;

/** Quanto o app espera, em cada chamada, por uma ordem; sem ordem a resposta acaba vazia e ele chama de novo. */
export const MACHINE_ORDERS_WAIT_SECONDS = 25;

/** `POST /api/ai/machines/:machineId/turns`. Corpo fechado; reenviar o mesmo `id` e seguro e nao roda o turno duas vezes. */
export interface MachineTurnInput {
  /** Estavel por mensagem (UUID do cliente): e a chave de idempotencia, o id do turno e, na conversa nova, o id da sessao no computador. */
  id: string;
  /** O modelo, do catalogo do app, que o computador relatou `ready`. */
  modelId: string;
  message: string;
  /** Na primeira mensagem; sem ele vale o projeto padrao das acoes de IA (`Geral`). Depois da conversa criada e ignorado. */
  projectId?: string;
  /** A conversa que esta continua (o `id` do `RequestDto`); so o computador que tem o historico dela a continua. */
  sessionId?: string;
  /** Como em `StartRequestInput.allowSensitive`: a mensagem vai inteira ao computador, sem marca no lugar do dado. */
  allowSensitive?: boolean;
}

/** O que a API devolve ao aceitar a mensagem: a conversa que o web abre e acompanha com `GET /api/requests/:requestId`. */
export interface MachineTurnAccepted {
  /** O id da conversa (a tarefa `chat`), o mesmo de `GET /api/requests/:id`. */
  requestId: string;
  turnId: string;
  /** `true` so na chamada que criou o turno; o reenvio do mesmo `id` devolve `false` e o mesmo resto. */
  created: boolean;
}

/** A ordem de rodar um turno. `resume` e `false` so no primeiro turno da conversa (o computador ainda nao tem o historico dela). */
export interface MachineTurnOrder {
  id: number;
  kind: "turn";
  turnId: string;
  /** O id da sessao local da conversa (`LocalChatStore` do app); o relato do turno usa o mesmo. */
  sessionId: string;
  modelId: string;
  message: string;
  projectId: string;
  resume: boolean;
}

/** A ordem de parar o turno que o computador aceitou. */
export interface MachineStopOrder {
  id: number;
  kind: "stop";
  turnId: string;
  sessionId: string;
}

/** O que cada frame do long poll traz. As de pasta (ADR 0098) nao passam pelo "aceitar" e se respondem pelo id delas. */
export type MachineOrder = MachineTurnOrder | MachineStopOrder | MachineFolderOrder;

/** Por que o "sim" nao veio: `expired` passou da validade, `cancelled` a pessoa parou antes, `unknown` nao existe (ou nao e deste computador). */
export const MACHINE_ORDER_REFUSALS = ["expired", "cancelled", "unknown"] as const;
export type MachineOrderRefusal = (typeof MACHINE_ORDER_REFUSALS)[number];

/** A resposta do "aceitar": o app so roda a ordem com `accepted: true`. Aceitar de novo a mesma ordem, do mesmo computador, repete o "sim". */
export type MachineOrderAcceptance = { accepted: true } | { accepted: false; reason: MachineOrderRefusal };

/** O computador a quem pertence a conversa, como o web precisa: se ela pode continuar (ele esta ligado) ou so se le. */
export interface LocalMachineDto {
  id: string;
  name: string;
  online: boolean;
}

/** Os `code` das recusas de um turno pedido de longe; as telas os traduzem. */
export const MACHINE_TURN_ERROR_CODES = [
  "machine_offline",
  "model_not_ready",
  "conversation_elsewhere",
  "turn_open",
  "turn_id_reused",
  "no_turn_to_stop",
] as const;
export type MachineTurnErrorCode = (typeof MACHINE_TURN_ERROR_CODES)[number];
export const MACHINE_TURN_ERROR_MESSAGES: Record<MachineTurnErrorCode, string> = {
  machine_offline: "Esse computador está desligado. Abra o app dele e tente de novo.",
  model_not_ready: "Esse modelo não está baixado nesse computador.",
  conversation_elsewhere: "Essa conversa só continua no computador em que ela começou.",
  turn_open: "Essa conversa ainda está respondendo. Espere o fim ou pare a resposta.",
  turn_id_reused: "Esse envio já foi usado para outra mensagem.",
  no_turn_to_stop: "Não há resposta em andamento para parar.",
};

/** O texto que fica na resposta do turno quando a ordem nao chegou a rodar: a pessoa le por que. */
export const MACHINE_ORDER_FAILURE_TEXTS: Record<"expired" | "cancelled", string> = {
  expired: "O computador não respondeu a tempo. A mensagem não foi processada: abra o app dele e envie de novo.",
  cancelled: "A resposta foi parada antes de o computador começar.",
};
