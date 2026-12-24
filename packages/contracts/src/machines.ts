/**
 * A maquina da pessoa (spec #501, ticket #526): o computador onde o app `candeia` roda e os programas de agente que ele
 * sabe usar. No codigo e na API e `machine`, nunca `computer`: "Computador" e o ambiente na nuvem (ADR 0065). Na tela e em
 * toda fala para a pessoa continua "computador". Valores sem dependencia, que todo cliente le em vez de repetir.
 */

/** Os programas que o app do computador sabe usar, na ordem em que as telas os mostram. Um novo entra aqui e no app. */
export const MACHINE_PROGRAMS = ["claude", "opencode", "codex"] as const;
export type MachineProgram = (typeof MACHINE_PROGRAMS)[number];

/** Em que sistema o app roda. */
export const MACHINE_SYSTEMS = ["linux", "macos", "windows"] as const;
export type MachineSystem = (typeof MACHINE_SYSTEMS)[number];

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
  system: MachineSystem;
  appVersion: string;
  programs: MachineProgramReport[];
}

/** Uma maquina na leitura: o relato, mais o id, se esta ligada e quando deu o ultimo sinal. */
export interface MachineDto extends MachineReport {
  id: string;
  online: boolean;
  /** ISO 8601, UTC. */
  lastSeenAt: string;
}

/** `GET /api/ai/machines`: as da pessoa, a mais recente primeiro. */
export interface MachinesDto {
  machines: MachineDto[];
}

/** O que o relato devolve: a maquina como ficou guardada. E um objeto para o que vier junto (os modelos, #532) caber. */
export interface MachineReportResult {
  machine: MachineDto;
}

/** Os `code` das recusas do registro, que as telas traduzem. */
export const MACHINE_ERROR_CODES = ["machine_limit_reached"] as const;
export type MachineErrorCode = (typeof MACHINE_ERROR_CODES)[number];
export const MACHINE_ERROR_MESSAGES: Record<MachineErrorCode, string> = {
  machine_limit_reached: `Você já tem ${MAX_MACHINES} computadores na lista. Remova um que não usa mais.`,
};
