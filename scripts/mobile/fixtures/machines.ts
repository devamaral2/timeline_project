/**
 * Fixtures dos computadores da pessoa (spec #501, ticket #526): as respostas de `GET /api/ai/machines` e o relato do app
 * (validados pelos schemas do contrato), os textos e as regras do web (`lib/machines`), para o Android (#527) dizer o mesmo
 * em cada estado: nenhum computador, ligado, desligado, sem conta e não instalado. O "agora" é fixo para o "visto há".
 */
import "../css-stub";
import { MACHINE_PROGRAMS, MACHINE_OFFLINE_AFTER_SECONDS, MAX_MACHINES } from "../../../packages/contracts/src/machines";
import type { MachineDto } from "../../../packages/contracts/src/machines";
import { machineDtoSchema, machineReportSchema, machinesSchema } from "../../../packages/contracts/src/schemas";
import { localWays, machineRow, SERVICE_PROGRAM, seenText, servicesWithLocalProgram, wayText } from "../../../apps/web/src/lib/machines/machines";
import { MACHINE_TEXTS } from "../../../apps/web/src/lib/machines/texts";

const NOW = "2026-12-24T12:00:00.000Z";
const ago = (minutes: number) => new Date(Date.parse(NOW) - minutes * 60_000).toISOString();

const machine = (patch: Partial<MachineDto> & Pick<MachineDto, "id" | "name">): MachineDto =>
  machineDtoSchema.parse({ system: "linux", appVersion: "0.4.2", online: true, lastSeenAt: ago(0), programs: [], ...patch });

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const READY = machine({ id: ID(1), name: "mesa-linux", programs: [{ program: "claude", state: "ready", version: "2.1.88" }] });
const MIXED = machine({
  id: ID(2),
  name: "notebook",
  programs: [
    { program: "claude", state: "signed_out", version: "2.1.88" },
    { program: "opencode", state: "ready", version: "2.6.3" },
    { program: "codex", state: "missing", version: null },
  ],
});
const OFF = machine({ id: ID(3), name: "antigo", online: false, lastSeenAt: ago(130), programs: [{ program: "claude", state: "ready", version: "2.1.88" }] });

/** Os estados da página, cada um com os computadores que o produzem. */
const CASES: [string, MachineDto[]][] = [
  ["none", []],
  ["online-ready", [READY]],
  ["offline", [OFF]],
  ["signed-out-and-missing", [MIXED]],
  ["several", [OFF, MIXED, READY]],
];

const SEEN_MINUTES = [0, 1, 4, 59, 60, 61, 60 * 23 + 59, 60 * 24, 60 * 24 * 3];

export function machinesFixtures(): Record<string, unknown> {
  const now = new Date(NOW);
  return {
    "machines-texts": {
      programWay: MACHINE_TEXTS.programWay,
      program: MACHINE_TEXTS.program,
      loginCommand: MACHINE_TEXTS.loginCommand,
      ready: MACHINE_TEXTS.ready,
      copy: MACHINE_TEXTS.copy,
      copied: MACHINE_TEXTS.copied,
      title: MACHINE_TEXTS.title,
      loading: MACHINE_TEXTS.loading,
      failed: MACHINE_TEXTS.failed,
      retry: MACHINE_TEXTS.retry,
      empty: MACHINE_TEXTS.empty,
      online: MACHINE_TEXTS.online,
      system: MACHINE_TEXTS.system,
      programState: MACHINE_TEXTS.programState,
      remove: MACHINE_TEXTS.remove,
      removeNote: MACHINE_TEXTS.removeNote,
      confirmRemove: MACHINE_TEXTS.confirmRemove,
      removing: MACHINE_TEXTS.removing,
      removeFailed: MACHINE_TEXTS.removeFailed,
      seenNow: MACHINE_TEXTS.seenNow,
      /** O que cada função de texto diz com um nome e um número de exemplo. */
      samples: {
        wayReady: MACHINE_TEXTS.wayReady("mesa-linux"),
        waySignedOut: MACHINE_TEXTS.waySignedOut("notebook"),
        wayMissing: MACHINE_TEXTS.wayMissing("notebook"),
        wayOff: MACHINE_TEXTS.wayOff("antigo", "visto há 2 h"),
        offline: MACHINE_TEXTS.offline("visto há 2 h"),
        appVersion: MACHINE_TEXTS.appVersion("0.4.2"),
        programLine: MACHINE_TEXTS.programLine("Claude", "pronto"),
        copyLabel: MACHINE_TEXTS.copyLabel("codex login"),
        removeLabel: MACHINE_TEXTS.removeLabel("mesa-linux"),
        removeQuestion: MACHINE_TEXTS.removeQuestion("mesa-linux"),
        removed: MACHINE_TEXTS.removed("mesa-linux"),
      },
    },
    "machines-limits": {
      programs: MACHINE_PROGRAMS,
      maxMachines: MAX_MACHINES,
      offlineAfterSeconds: MACHINE_OFFLINE_AFTER_SECONDS,
      serviceProgram: SERVICE_PROGRAM,
    },
    /** `GET /api/ai/machines` e o corpo do relato do app. */
    "machines-list": machinesSchema.parse({ machines: [OFF, MIXED, READY] }),
    "machines-list-empty": machinesSchema.parse({ machines: [] }),
    "machines-report": machineReportSchema.parse({
      name: "mesa-linux",
      system: "linux",
      appVersion: "0.4.2",
      programs: [{ program: "claude", state: "ready", version: "2.1.88" }, { program: "codex", state: "missing", version: null }],
    }),
    "machines-rules": {
      now: NOW,
      cases: CASES.map(([name, machines]) => ({
        name,
        machines,
        services: servicesWithLocalProgram(machines),
        ways: MACHINE_PROGRAMS.map((program) => ({
          program,
          ways: localWays(program, machines).map((way) => ({ ...way, text: wayText(way, now) })),
        })),
        rows: machines.map((entry) => machineRow(entry, now)),
      })),
      seen: SEEN_MINUTES.map((minutes) => ({ lastSeenAt: ago(minutes), result: seenText(ago(minutes), now) })),
    },
  };
}
