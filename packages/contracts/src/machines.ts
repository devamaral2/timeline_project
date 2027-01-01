/**
 * A maquina da pessoa (spec #501, ticket #526): o computador onde o app `candeia` roda e os programas de agente que ele
 * sabe usar. No codigo e na API e `machine`, nunca `computer`: "Computador" e o ambiente na nuvem (ADR 0065). Na tela e em
 * toda fala para a pessoa continua "computador". Valores sem dependencia, que todo cliente le em vez de repetir.
 */

/** Os programas que o app do computador sabe usar, na ordem em que as telas os mostram. Um novo entra aqui e no app. */
export const MACHINE_PROGRAMS = ["claude", "opencode", "codex"] as const;
export type MachineProgram = (typeof MACHINE_PROGRAMS)[number];

/** Em que sistema o app roda. */
export const MACHINE_OSES = ["linux", "macos", "windows"] as const;
export type MachineOs = (typeof MACHINE_OSES)[number];

/**
 * A situacao de um programa na maquina, numa palavra so (nao ha "sem instalar e com conta"): `ready` esta instalado e com a
 * conta ligada, `signed_out` esta instalado e sem conta, `missing` nao esta instalado.
 */
export const MACHINE_PROGRAM_STATES = ["ready", "signed_out", "missing"] as const;
export type MachineProgramState = (typeof MACHINE_PROGRAM_STATES)[number];

/** Quantas maquinas uma pessoa guarda. Passando disso, a nova e recusada ate ela remover uma. */
export const MAX_MACHINES = 10;
/** O nome da maquina, em pontos de codigo, sem as pontas em branco. */
export const MAX_MACHINE_NAME = 40;
/** O numero de versao de um programa e o do app: so o numero, sem texto em volta. */
export const MAX_MACHINE_VERSION = 32;

/** O id que o app gera uma vez e guarda: um UUID aleatorio, que nao vem da maquina. */
export const MACHINE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/**
 * O nome: letras, numeros, espaco e poucos sinais (ponto, sublinhado, hifen, parenteses, apostrofo). Barra, arroba e dois
 * pontos ficam de fora, para um caminho ou um e-mail nao passar por nome.
 */
export const MACHINE_NAME_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} ._()'\u2019-]*$/u;
/** `2.1.88`, `0.180.0`, `1.0.0-beta.2`. */
export const MACHINE_VERSION_PATTERN = /^[0-9A-Za-z][0-9A-Za-z.+_-]*$/;

/** De quanto em quanto tempo o app diz que esta vivo; ele tambem o diz quando algo muda. */
export const MACHINE_HEARTBEAT_SECONDS = 60;
/**
 * Sem sinal por este tempo, a maquina aparece desligada. E o unico lugar com esse numero: a API o aplica ao ler (nao ha
 * rotina que feche nada) e as telas so mostram o `online` que ela devolve. Tres batidas do app.
 */
export const MACHINE_OFFLINE_AFTER_SECONDS = 3 * MACHINE_HEARTBEAT_SECONDS;

/** A maquina esta ligada: o ultimo sinal e de ate `MACHINE_OFFLINE_AFTER_SECONDS` atras. */
export function machineOnline(lastSeenAt: string | Date, now: Date): boolean {
  const seen = typeof lastSeenAt === "string" ? Date.parse(lastSeenAt) : lastSeenAt.getTime();
  return now.getTime() - seen <= MACHINE_OFFLINE_AFTER_SECONDS * 1000;
}

/**
 * Os modelos que a maquina roda sozinha (spec #524, ticket #532, ADR 0090, 0091 e 0100). Os sugeridos moram num arquivo de dados
 * (`local-models.json`) e os outros vem da busca no Ollama: o TypeScript nao nomeia modelo, so conta o que o computador relata.
 */

/** Se o modelo cabe na maquina, como o app a mede (memoria da placa e do computador): "roda bem", "fica lento" e "nao cabe". */
export const MACHINE_MODEL_FITS = ["good", "slow", "no"] as const;
export type MachineModelFit = (typeof MACHINE_MODEL_FITS)[number];

/** Onde o modelo esta na maquina: `available` nao baixado (ou parado), `downloading` baixando e `ready` baixado e conferido. */
export const MACHINE_MODEL_STATES = ["available", "downloading", "ready"] as const;
export type MachineModelState = (typeof MACHINE_MODEL_STATES)[number];

/**
 * Por que o ultimo pedido de baixar nao andou, dito pelo app: `no_space` sem espaco em disco, `needs_program` falta o programa que
 * roda o modelo e o ok da pessoa para instala-lo (de longe nao ha quem de o ok), `does_not_fit` o modelo nao cabe na maquina e
 * `failed` a rede ou a conferencia do arquivo falhou: estes so valem num modelo `available`. `in_use` e o pedido de apagar recusado
 * porque o modelo esta respondendo, e so vale num `ready`.
 */
export const MACHINE_MODEL_FAILURES = ["no_space", "needs_program", "does_not_fit", "failed", "in_use"] as const;
export type MachineModelFailure = (typeof MACHINE_MODEL_FAILURES)[number];

/** O que a pessoa pede de longe: baixar um modelo, parar o download que esta andando ou apagar o arquivo do computador. */
export const MACHINE_REQUEST_ACTIONS = ["download", "stop", "delete"] as const;
export type MachineRequestAction = (typeof MACHINE_REQUEST_ACTIONS)[number];

/** Quantos modelos uma maquina relata: os sugeridos e os que a pessoa trouxe do Ollama. O teto so limita o corpo. */
export const MAX_MACHINE_MODELS = 100;
/** Quantos projetos com pasta um computador conta. */
export const MAX_MACHINE_LINKED_PROJECTS = 500;
/** O teto do corpo do relato da maquina, no gateway e na API: cabe `MAX_MACHINE_MODELS` com os maiores nomes e `MAX_MACHINE_LINKED_PROJECTS`. */
export const MACHINE_REPORT_BODY_LIMIT_BYTES = 128 * 1024;
export const MAX_MACHINE_MODEL_ID = 120;
/** O id do modelo ("bonsai-2-9b", ou `ollamaModelId`) e o da empresa ("prismml", o que o seletor usa para a marca). */
export const MACHINE_MODEL_ID_PATTERN = /^[a-z0-9][a-z0-9._~-]{0,119}$/;
/** Um arquivo de modelo pesa gigabytes; mais de 1 TiB e engano. */
export const MAX_MACHINE_MODEL_BYTES = 2 ** 40;
/**
 * Quanto um pedido de longe vale sem o computador le-lo (desligado, sem rede): passado isto ele nao e mais entregue nem mostrado, e
 * quem ainda quiser pede de novo. Evita um computador que liga dias depois comecar a baixar gigabytes que ninguem mais queria.
 * Conta-se na leitura, como o `online`: nao ha rotina que o feche.
 */
export const MACHINE_REQUEST_VALID_SECONDS = 24 * 60 * 60;

/** O pedido de longe ainda vale: foi feito ha no maximo `MACHINE_REQUEST_VALID_SECONDS`. */
export function requestValid(requestedAt: string | Date, now: Date): boolean {
  const asked = typeof requestedAt === "string" ? Date.parse(requestedAt) : requestedAt.getTime();
  return now.getTime() - asked <= MACHINE_REQUEST_VALID_SECONDS * 1000;
}

const GIB = 1024 ** 3;
/**
 * O que um modelo ocupa na memoria alem do arquivo: a conversa (16 mil tokens a 128 KiB) e a area de trabalho. A mesma conta do
 * computador (`ModelFit::needed` no app Candeia).
 */
export const MODEL_MEMORY_OVERHEAD_BYTES = 16384 * 128 * 1024 + 512 * 1024 * 1024;
/** As memorias que os computadores costumam ter, em GB. */
const RAM_SIZES_GB = [8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256, 384, 512, 768, 1024];

/**
 * A memoria RAM recomendada para um modelo, em GB: a do menor computador em que cabem o modelo, a conversa e 3 GiB do sistema e dos
 * outros programas. Sai so do tamanho do arquivo, entao vale para qualquer modelo; quem tem placa de video usa a memoria dela antes.
 */
export function recommendedRamGb(bytes: number): number {
  const needed = (bytes + MODEL_MEMORY_OVERHEAD_BYTES) / GIB + 3;
  return RAM_SIZES_GB.find((size) => size >= needed) ?? Math.ceil(needed);
}

/** De onde sai o arquivo de um modelo. Sao so partes conferidas: o computador monta o endereco (`machineModelUrl`), nunca o recebe. */
export type MachineModelSource =
  | { kind: "huggingface"; repository: string; revision: string; file: string }
  | { kind: "ollama"; name: string; tag: string };

/** Tudo o que o computador precisa para baixar um modelo e conferir que veio o certo. */
export interface MachineModelSpec {
  id: string;
  name: string;
  company: string;
  companyId: string;
  bytes: number;
  sha256: string;
  source: MachineModelSource;
}

/** Um modelo como o app o relata. O corpo e fechado: nao ha onde caiba caminho, endereco, hash nem revisao. */
export interface MachineModelReport {
  id: string;
  /** "Bonsai 2 9B": o nome que a pessoa le. */
  name: string;
  /** "PrismML": quem fez o modelo. */
  company: string;
  /** O id da empresa, o mesmo que o seletor usa para a marca. */
  companyId: string;
  /** O tamanho do arquivo, em bytes. */
  bytes: number;
  fit: MachineModelFit;
  state: MachineModelState;
  /** Quanto ja baixou: so enquanto `downloading` (nunca mais que `bytes`), senao `null`. */
  downloadedBytes: number | null;
  /** Por que o ultimo pedido nao andou; `null` quando nao houve falha ou ela ja foi superada. */
  failure: MachineModelFailure | null;
}

/** O pedido de longe que espera o computador, como a pessoa o ve. `id` cresce por maquina e e o que o app confirma. */
export interface MachineModelRequestView {
  id: number;
  action: MachineRequestAction;
  /** ISO 8601, UTC. */
  requestedAt: string;
}

/**
 * Um modelo na leitura: o relato, a memoria recomendada, a descricao (`null` fora dos sugeridos) e o pedido de longe ainda nao cumprido
 * (`null` quando nao ha). Um modelo pedido que o computador ainda nao leu aparece com `fit: null`: ninguem mediu se ele cabe.
 */
export interface MachineModelDto extends Omit<MachineModelReport, "fit"> {
  fit: MachineModelFit | null;
  description: string | null;
  ramGb: number;
  request: MachineModelRequestView | null;
}

/** Um pedido a cumprir, na resposta do relato: o app o le, cumpre ou recusa (dizendo o motivo no `failure`) e o confirma no relato seguinte. */
export interface MachineRequestToFulfil {
  id: number;
  modelId: string;
  action: MachineRequestAction;
  /** O que baixar; so no `download`. `null` nos outros e no `download` de um modelo que so o computador conhece: foi ele que o relatou. */
  model: MachineModelSpec | null;
}

/**
 * `PUT /api/ai/machines/:machineId/models/:modelId/request`: o que a pessoa pede de longe. O modelo e um sugerido, um que o computador
 * relatou ou, para baixar, um achado na busca do Ollama (`ollamaModelId`).
 */
export interface MachineModelRequestInput {
  action: MachineRequestAction;
}

/** Um programa como o app o relata. `version` e `null` so quando o programa nao esta instalado, ou quando nao deu para le-la. */
export interface MachineProgramReport {
  program: MachineProgram;
  state: MachineProgramState;
  version: string | null;
}

/**
 * `PUT /api/ai/machines/:machineId`: o que o app diz da maquina. O corpo e fechado: nao ha onde caiba credencial, e-mail da
 * conta, plano, caminho de arquivo nem o nome de usuario do sistema (o nome da maquina o app tira, e a API recusa o que
 * parece caminho ou e-mail).
 */
export interface MachineReport {
  name: string;
  os: MachineOs;
  appVersion: string;
  programs: MachineProgramReport[];
  /** Os modelos do catalogo do app, todos, com o estado de cada um. Sempre presente; vazia se o app nao tem catalogo. */
  models: MachineModelReport[];
  /**
   * O maior id de pedido de longe que o app ja leu e tratou, com todos os de id menor (0 se nenhum). E como o servidor sabe que o
   * app viu o pedido: o estado de cada modelo neste relato e o resultado. Um relato velho carrega um id velho e nao resolve um pedido novo.
   */
  handledRequestId: number;
  /**
   * Os projetos da pessoa que tem uma pasta neste computador (ADR 0103): so os ids, nunca o caminho. Ausente, o que o servidor ja
   * sabia continua valendo.
   */
  linkedProjectIds?: string[];
}

/** Uma maquina na leitura: o relato (sem o `handledRequestId` e o `linkedProjectIds`, que nao sao da tela dos computadores), mais o id, se esta ligada e quando deu o ultimo sinal. */
export interface MachineDto extends Omit<MachineReport, "models" | "handledRequestId" | "linkedProjectIds"> {
  id: string;
  models: MachineModelDto[];
  online: boolean;
  /** ISO 8601, UTC. */
  lastSeenAt: string;
}

/** Um modelo sugerido, como a API o entrega antes de existir computador: o que a tela mostra, nada para baixar. */
export interface MachineCatalogModelDto {
  id: string;
  name: string;
  company: string;
  companyId: string;
  /** Uma frase sobre para que o modelo serve. */
  description: string;
  bytes: number;
  ramGb: number;
}

/**
 * `GET /api/ai/machines`: as da pessoa, a mais recente primeiro, e o `catalog` dos modelos sugeridos (`local-models.json`),
 * para a tela mostra-los mesmo sem nenhum computador.
 */
export interface MachinesDto {
  machines: MachineDto[];
  catalog: MachineCatalogModelDto[];
}

/**
 * O que o relato devolve: a maquina como ficou guardada e os pedidos de longe que o app deve cumprir (baixar, parar ou apagar), todos os
 * que ainda valem e que ele ainda nao confirmou, do mais antigo ao mais novo. Entregar o mesmo pedido de novo e normal.
 */
export interface MachineReportResult {
  machine: MachineDto;
  requests: MachineRequestToFulfil[];
}

/** O que o pedido de longe devolve: a maquina como ficou, com o pedido no modelo. */
export interface MachineRequestResult {
  machine: MachineDto;
}

/** Os `code` das recusas do registro, que as telas traduzem. */
export const MACHINE_ERROR_CODES = ["machine_limit_reached", "model_not_on_machine", "model_does_not_fit", "model_limit_reached"] as const;
export type MachineErrorCode = (typeof MACHINE_ERROR_CODES)[number];
export const MACHINE_ERROR_MESSAGES: Record<MachineErrorCode, string> = {
  machine_limit_reached: `Você já tem ${MAX_MACHINES} computadores na lista. Remova um que não usa mais.`,
  model_not_on_machine: "Esse computador não tem esse modelo na lista dele. Abra o app no computador e tente de novo.",
  model_does_not_fit: "Esse modelo não cabe na memória livre desse computador agora.",
  model_limit_reached: "Esse computador já tem modelos demais na lista. Apague um que não usa mais.",
};
