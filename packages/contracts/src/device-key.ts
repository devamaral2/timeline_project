/**
 * Constantes da chave de dispositivo e da entrega do serviço local de transcrição (spec #39) que o auth, a API e o
 * serviço local precisam ler iguais. É JS de verdade (o `index.ts` só tem tipos), por isso tem o subpath
 * `@repo/contracts/device-key`: quem importa daqui não carrega o zod do `schemas.ts`.
 */

/** A permissão da chave de dispositivo do serviço local de transcrição: reservar, renovar e entregar pedidos. */
export const TRANSCRIPTION_WORK_PERMISSION = "transcription:work";

/** O prefixo que distingue a chave de dispositivo de um JWT de sessão no `Authorization: Bearer`. */
export const DEVICE_KEY_PREFIX = "bdk_";

/**
 * O teto do corpo da entrega do serviço local (`POST /api/transcription-worker/deliver`), no gateway e na API. A
 * entrega vale até `TRANSCRIPTION_DELIVERY_MAX_BYTES` (2 MiB, na API); entre os dois a recusa é uma resposta do
 * pedido, e acima deste o corpo é cortado (413).
 */
export const TRANSCRIPTION_DELIVERY_BODY_LIMIT_BYTES = 4 * 1024 * 1024;

/** A permissão da chave de dispositivo do pipeline local: só relata a execução de deploy (ADR 0031), nada mais. */
export const DEPLOY_REPORT_PERMISSION = "deploy:report";

/** A permissão da chave do programa que roda modelos no computador da pessoa (ADR 0098). Ela é presa a um computador só. */
export const LOCAL_MODELS_PERMISSION = "local-models:run";

/** As permissões que uma chave de dispositivo pode ter. */
export const DEVICE_PERMISSIONS = [TRANSCRIPTION_WORK_PERMISSION, DEPLOY_REPORT_PERMISSION, LOCAL_MODELS_PERMISSION] as const;

/** O prefixo das rotas do programa dos modelos: `/api/local-models/<id do computador>/...`, e só o computador da chave. */
export const LOCAL_MODELS_ROUTE_PREFIX = "api/local-models";

/** `POST`, com sessão: o código de uso único que liga o programa à conta (`MachinePairingDto`). */
export const MACHINE_PAIRINGS_PATH = "/auth/machine-pairings";
/** `POST`, sem sessão: o programa troca o código pela chave do computador (`PairedMachineDto`). */
export const MACHINE_PAIR_PATH = "/auth/machine-pairings/pair";
export interface MachinePairingDto {
  code: string;
  /** ISO 8601, UTC. */
  expiresAt: string;
}
export interface PairedMachineDto {
  /** A chave de dispositivo; só aparece aqui. */
  key: string;
}

/** O prefixo das rotas do relato de deploy (`/api/deploy-report/*`): só a chave com `DEPLOY_REPORT_PERMISSION` entra. */
export const DEPLOY_REPORT_ROUTE_PREFIX = "api/deploy-report";

/** O teto do corpo do estado da execução (`PUT /api/deploy-report/runs/:runId`): o instantâneo tem uma dúzia de etapas. */
export const DEPLOY_REPORT_BODY_LIMIT_BYTES = 64 * 1024;

/**
 * O teto do texto de um pedaço de log (`PUT /api/deploy-report/runs/:runId/steps/:stepId/log`), em bytes UTF-8 do
 * texto já redigido. O relator corta o pedaço para caber, e a API recusa acima disto.
 */
export const DEPLOY_LOG_CHUNK_MAX_BYTES = 64 * 1024;

/**
 * O teto do corpo do pedaço de log no gateway. O log tem bytes ESC (`\u001b` vira 6 bytes em JSON), então o corpo
 * chega a 6 vezes o texto: o teto do pedaço vezes seis, mais folga para o envelope.
 */
export const DEPLOY_LOG_BODY_LIMIT_BYTES = 512 * 1024;

/**
 * O teto do corpo do relato do chat local (`PUT /api/requests/local/:sessionId`, ADR 0032) no gateway: ate
 * `LOCAL_CHAT_MAX_TURNS_PER_REPORT` turnos, cada um com a mensagem, a resposta e o rastro ja nos tetos de
 * `LOCAL_CHAT_LIMITS`. Acima disto o gateway recusa o corpo, antes de a API ler.
 */
export const LOCAL_CHAT_REPORT_BODY_LIMIT_BYTES = 512 * 1024;
