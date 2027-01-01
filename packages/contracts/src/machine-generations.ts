/**
 * Um modelo do computador da pessoa como provedor do agente (ADR 0107). O agente roda no worker, com as ferramentas, as skills e as
 * permissoes de qualquer outro modelo; so a chamada ao modelo vai ao computador. O worker grava o pedido, a API o entrega ao app
 * Candeia pelo long poll das ordens (so o id e o modelo), o app **pega** o pedido, chama o `llama-server` dele e devolve, em pedacos e
 * na ordem, o que ele respondeu.
 *
 *  - `GET  /api/ai/machines/:machineId/orders`: entre as ordens, `MachineGenerationOrder`, ate o app pegar.
 *  - `POST /api/ai/machines/:machineId/generations/:generationId/claim`: devolve `MachineGenerationJob`, uma vez so (404 depois disso).
 *  - `POST /api/ai/machines/:machineId/generations/:generationId/output`: `MachineGenerationOutput`, resposta `MachineGenerationReceipt`.
 *
 * O app so chama `/v1/chat/completions` do proprio `llama-server`, com o modelo pedido, e nunca um endereco que veio daqui.
 */
import { MACHINE_ID_PATTERN } from "./machines";

/** O provedor de um computador: o prefixo mais o id dele. O modelo da escolha e o id que o computador relata ("bonsai-2-9b"). */
export const MACHINE_PROVIDER_ID_PREFIX = "machine-";
export const machineProviderId = (machineId: string): string => `${MACHINE_PROVIDER_ID_PREFIX}${machineId}`;
/** O id do computador de um provedor; `undefined` quando o provedor nao e um computador. */
export function machineOfProvider(provider: string): string | undefined {
  if (!provider.startsWith(MACHINE_PROVIDER_ID_PREFIX)) return undefined;
  const id = provider.slice(MACHINE_PROVIDER_ID_PREFIX.length);
  return MACHINE_ID_PATTERN.test(id) ? id : undefined;
}
export const isMachineProviderId = (provider: string): boolean => machineOfProvider(provider) !== undefined;
/** Quem escreveu, quando so se sabe o id (o computador saiu da lista depois). */
export const MACHINE_PROVIDER_LABEL = "Computador";

/** Quantos tokens o app abre no `llama-server`: as instrucoes e as ferramentas do agente, resumidas para ele, ocupam perto de 12 mil. */
export const LOCAL_MODEL_CONTEXT_TOKENS = 32_768;
/** O maximo de uma resposta, raciocinio incluido. */
export const LOCAL_MODEL_MAX_TOKENS = 6_144;

/** O teto de um pedaco, em unidades UTF-16: com o texto escapado no JSON, cabe no teto comum de corpo. O que passa vai no pedaco seguinte. */
export const MAX_MACHINE_GENERATION_CHUNK = 4 * 1024;
/** De quanto em quanto tempo o app diz que segue nisso, mesmo sem nada a mandar (abrindo o modelo, lendo o pedido). */
export const MACHINE_GENERATION_BEAT_SECONDS = 5;
/** Sem o app pegar o pedido por este tempo, o computador esta desligado. Cabe um long poll que acabou de fechar e a espera seguinte. */
export const MACHINE_GENERATION_CLAIM_SECONDS = 30;
/** Sem sinal por este tempo depois de pegar, o computador sumiu no meio. */
export const MACHINE_GENERATION_LOST_SECONDS = 45;

/** O pedido na fila, como o long poll o traz. Nao passa pelo "aceitar": quem o pega e o `claim`. */
export interface MachineGenerationOrder {
  id: string;
  kind: "generate";
  modelId: string;
}

/** O que gerar: o corpo do `/v1/chat/completions` do `llama-server`, sempre em fluxo. */
export interface MachineGenerationJob {
  modelId: string;
  request: Record<string, unknown>;
}

/** Por que o computador nao gerou. Os nomes sao os de `LocalModelSession::error()` do app, que a API traduz. */
export const MACHINE_GENERATION_FAILURES = ["missing", "version", "modelFile", "memory", "process", "timeout"] as const;
export type MachineGenerationFailure = (typeof MACHINE_GENERATION_FAILURES)[number];

export interface MachineGenerationOutput {
  /** 0, 1, 2...: reenviar o mesmo numero e seguro. */
  seq: number;
  /** O status HTTP do `llama-server`, a partir do momento em que ele responde. */
  status?: number;
  /** O corpo da resposta dele, como veio (SSE, ou o JSON de um erro). Vazio e so um sinal de vida. */
  text: string;
  /** O ultimo pedaco: a resposta acabou. */
  done?: boolean;
  /** O `llama-server` nem chegou a responder, ou parou no meio; acaba a geracao. */
  failure?: MachineGenerationFailure;
}

/** `false`: ninguem mais espera (a pessoa parou, o worker desistiu). O app interrompe o modelo. */
export interface MachineGenerationReceipt {
  wanted: boolean;
}

export const MACHINE_OFFLINE_CODE = "machine_offline";
export const MACHINE_FAILED_CODE = "machine_failed";

/** O que a pessoa le quando o computador nao gerou. */
export const MACHINE_GENERATION_FAILURE_TEXTS: Record<MachineGenerationFailure, string> = {
  missing: "O programa que roda os modelos não está instalado nesse computador. Abra o Candeia nele e instale por lá.",
  version: "O programa que roda os modelos é de uma versão que o Candeia não usa. Atualize-o pelo Candeia.",
  modelFile: "O arquivo do modelo não está inteiro nesse computador. Baixe-o de novo pelo Candeia.",
  memory: "O computador ficou sem memória para abrir esse modelo.",
  process: "O modelo parou no meio nesse computador. Tente de novo.",
  timeout: "O modelo demorou demais para abrir nesse computador. Tente de novo.",
};
