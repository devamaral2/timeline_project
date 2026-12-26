import { MACHINE_PROGRAMS, type MachineDto, type MachineProgram, type MachineProgramState, type ModelCompanyDto } from "@repo/contracts";
import { MACHINE_TEXTS as TEXTS } from "./texts";

/**
 * As regras dos computadores da pessoa na página "Provedores" (ticket #526). Funções puras, sem React, para o Android as
 * reproduzir pelas fixtures. Quem diz se o computador está ligado é a API (`online`, de um tempo só, em `@repo/contracts`):
 * aqui só se lê.
 */

/** O programa de cada serviço da página: o serviço que o programa local liga. */
export const SERVICE_PROGRAM: Readonly<Record<string, MachineProgram>> = { anthropic: "claude", opencode: "opencode", openai: "codex" };

/** `off` é o computador sem sinal: o que ele tem de cada programa não vale agora. */
export type WayState = MachineProgramState | "off";

/** Um programa local de um serviço, num computador. */
export interface LocalWay {
  machineId: string;
  machineName: string;
  program: MachineProgram;
  state: WayState;
  /** O comando oficial de entrar, só quando falta a conta. */
  command: string | null;
  lastSeenAt: string;
}

/** As vias locais do programa, uma por computador que o conhece, na ordem da API; o computador sem sinal vem depois dos ligados. */
export function localWays(program: MachineProgram, machines: readonly MachineDto[]): LocalWay[] {
  const ways = machines.flatMap((machine) => {
    const entry = machine.programs.find((candidate) => candidate.program === program);
    if (!entry) return [];
    const state: WayState = machine.online ? entry.state : "off";
    return [{
      machineId: machine.id,
      machineName: machine.name,
      program,
      state,
      command: state === "signed_out" ? TEXTS.loginCommand[program] : null,
      lastSeenAt: machine.lastSeenAt,
    }];
  });
  return [...ways.filter((way) => way.state !== "off"), ...ways.filter((way) => way.state === "off")];
}

/** Os serviços com um programa local pronto num computador ligado: entram em "Ligados". */
export function servicesWithLocalProgram(machines: readonly MachineDto[]): string[] {
  return Object.entries(SERVICE_PROGRAM)
    .filter(([, program]) => localWays(program, machines).some((way) => way.state === "ready"))
    .map(([service]) => service);
}

/**
 * O Claude Code do computador que roda o próprio app está ligado para esta pessoa (ADR 0037): quem diz é a lista de modelos, que só
 * traz a conexão `claude_code` quando o programa responde e a conta é dela.
 */
export function claudeOnHost(companies: readonly ModelCompanyDto[]): boolean {
  return companies.some((company) => company.models.some((model) => model.connections.some((connection) => connection.provider === "claude_code")));
}

/** O subtítulo de uma via local. */
export function wayText(way: LocalWay, now: Date): string {
  if (way.state === "ready") return TEXTS.wayReady(way.machineName);
  if (way.state === "signed_out") return TEXTS.waySignedOut(way.machineName);
  if (way.state === "missing") return TEXTS.wayMissing(way.machineName);
  return TEXTS.wayOff(way.machineName, seenText(way.lastSeenAt, now));
}

/** "visto há 5 min", "visto há 2 h", "visto há 3 dias". */
export function seenText(lastSeenAt: string, now: Date): string {
  const minutes = Math.max(0, Math.floor((now.getTime() - Date.parse(lastSeenAt)) / 60_000));
  if (minutes < 1) return TEXTS.seenNow;
  if (minutes < 60) return TEXTS.seenMinutes(minutes);
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return TEXTS.seenHours(hours);
  return TEXTS.seenDays(Math.floor(hours / 24));
}

/** Uma linha da lista dos computadores. */
export interface MachineRow {
  id: string;
  name: string;
  os: string;
  appVersion: string;
  online: boolean;
  /** "Ligado" ou "Desligado, visto há 2 h". */
  status: string;
  /** "Claude: pronto", "OpenCode: sem conta", "Codex: não instalado", na ordem dos programas. */
  programs: string[];
}

export function machineRow(machine: MachineDto, now: Date): MachineRow {
  const told = new Map(machine.programs.map((entry) => [entry.program, entry.state]));
  return {
    id: machine.id,
    name: machine.name,
    os: TEXTS.os[machine.os],
    appVersion: TEXTS.appVersion(machine.appVersion),
    online: machine.online,
    status: machine.online ? TEXTS.online : TEXTS.offline(seenText(machine.lastSeenAt, now)),
    programs: MACHINE_PROGRAMS.flatMap((program) => {
      const state = told.get(program);
      return state ? [TEXTS.programLine(TEXTS.program[program], TEXTS.programState[state])] : [];
    }),
  };
}
