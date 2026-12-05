/**
 * O contrato do relato de deploy do pipeline local com a API (spec #249, ADR 0031). Quem relata é `scripts/pipeline`,
 * com a chave de dispositivo `deploy:report`; quem lê é a tela da tarefa de deploy. O estado da execução é o
 * instantâneo inteiro: reenviar o mesmo é seguro, e o seguinte substitui o anterior.
 */

/** O estado de uma etapa do pipeline. A tela diz cada um por extenso: na fila, executando, feito, falhou, interrompida, aviso, pulada. */
export type DeployStepState = "pending" | "running" | "passed" | "failed" | "stopped" | "warning" | "skipped";

/** O status da execução: é o do pipeline, e vira o status da tarefa de deploy sem tradução. */
export type DeployRunStatus = "running" | "completed" | "failed" | "interrupted";

/** Como a execução foi disparada: pelo timer a cada 2 minutos ou à mão. */
export type DeployTrigger = "timer" | "manual";

/** Uma etapa de deploy: o que o pipeline roda dentro de uma sessão de deploy. Não é o passo de um pedido. */
export interface DeployStep {
  /** Estável dentro da execução; é a chave do log da etapa. */
  id: string;
  name: string;
  state: DeployStepState;
  /** Etapa leve (APK, extensão): falhar vira `warning` e não derruba o deploy. */
  light: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  /** A razão que o pipeline deu (por que não precisou rodar, o aviso de uma etapa leve). */
  note: string | null;
  /** Quantos bytes do log da etapa o pipeline já tem em disco. */
  logBytes: number;
}

/** Uma sessão de deploy: o grupo do pipeline, com etapas que rodam juntas. Não é a Sessão da conversa antiga do chat. */
export interface DeploySession {
  id: string;
  title: string;
  steps: DeployStep[];
}

/** `PUT /api/deploy-report/runs/:runId`: o instantâneo inteiro da execução. A identidade da execução vai no caminho. */
export interface DeployRunSnapshot {
  commit: string;
  message: string;
  trigger: DeployTrigger;
  startedAt: string;
  finishedAt: string | null;
  status: DeployRunStatus;
  /** A frase do pipeline sobre como terminou. */
  conclusion: string | null;
  sessions: DeploySession[];
}

export interface DeployRunReportResult {
  /** A tarefa de deploy da execução. */
  taskId: string;
  /** `true` só na primeira chamada da execução, a que criou a tarefa. */
  created: boolean;
}

/**
 * `PUT /api/deploy-report/runs/:runId/steps/:stepId/log`: um pedaço do log da etapa. `offset` e `bytes` contam bytes do
 * ARQUIVO de log do pipeline (o mesmo espaço do `logBytes` do instantâneo); `text` é o que saiu do computador, já com os
 * segredos trocados por `***`, e por isso o tamanho dele não é `bytes`.
 */
export interface DeployLogChunkInput {
  /** Onde o pedaço começa no arquivo: a API só anexa quando é o tamanho que ela já tem. */
  offset: number;
  /** Quantos bytes do arquivo o pedaço cobre. */
  bytes: number;
  text: string;
}

/** A resposta do pedaço (200) e do buraco (409): quantos bytes do arquivo a API já tem desta etapa. */
export interface DeployLogAppendResult {
  size: number;
}

/** Um pedaço guardado do log, com a hora em que chegou à API. */
export interface DeployStepLogChunk {
  offset: number;
  bytes: number;
  text: string;
  receivedAt: string;
}

/**
 * `GET /api/tasks/:taskId/deploy/steps/:stepId/log?offset=N`: os pedaços que começam em `offset` ou depois. Quando o
 * teto cortou o meio do log, os pedaços não são contíguos (o `offset` salta) e `cut` é `true`.
 */
export interface DeployStepLogRead {
  chunks: DeployStepLogChunk[];
  /** Quantos bytes do arquivo a API já tem: de onde a próxima leitura continua. */
  nextOffset: number;
  /** O teto de tamanho já cortou parte deste log. */
  cut: boolean;
  /** A etapa ainda roda (e a execução também). */
  running: boolean;
  /** O texto foi apagado pela retenção (30 dias depois do fim da execução): a tela diz "Log removido". */
  removed: boolean;
}
