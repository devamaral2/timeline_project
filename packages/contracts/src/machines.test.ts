import { describe, expect, it } from "vitest";
import { MACHINE_OFFLINE_AFTER_SECONDS, MACHINE_PROGRAMS, machineOnline } from "./machines";
import { LOCAL_PROGRAMS, machineDtoSchema, machineReportSchema, machinesSchema } from "./schemas";

const ID = "0b7f3a52-6c1e-4d8a-9a43-2f1d5c8e7b90";
const report = {
  name: "mesa-linux",
  system: "linux",
  appVersion: "0.4.2",
  programs: [
    { program: "claude", state: "ready", version: "2.1.88" },
    { program: "opencode", state: "signed_out", version: "2.6.3" },
    { program: "codex", state: "missing", version: null },
  ],
};

describe("o relato da maquina", () => {
  it("aceita maquina, versao do app e, por programa, a situacao e a versao", () => {
    expect(machineReportSchema.parse(report)).toEqual(report);
  });

  it("so conhece os programas com que o app sabe conversar, e cada um uma vez", () => {
    expect(MACHINE_PROGRAMS.every((program) => (LOCAL_PROGRAMS as readonly string[]).includes(program))).toBe(true);
    expect(machineReportSchema.safeParse({ ...report, programs: [{ program: "gemini", state: "ready", version: "1.0.0" }] }).success).toBe(false);
    const twice = [report.programs[0], report.programs[0]];
    expect(machineReportSchema.safeParse({ ...report, programs: twice }).success).toBe(false);
  });

  it("nao deixa um programa ausente ter versao nem um instalado ficar sem situacao", () => {
    expect(machineReportSchema.safeParse({ ...report, programs: [{ program: "codex", state: "missing", version: "1.0.0" }] }).success).toBe(false);
    expect(machineReportSchema.safeParse({ ...report, programs: [{ program: "codex", state: "installed", version: "1.0.0" }] }).success).toBe(false);
  });

  it("recusa campo a mais, em qualquer nivel: credencial, e-mail, plano, caminho e usuario nao tem onde entrar", () => {
    for (const extra of ["token", "email", "plan", "path", "user", "account", "login", "apiKey"]) {
      expect(machineReportSchema.safeParse({ ...report, [extra]: "x" }).success).toBe(false);
      const program = { program: "claude", state: "ready", version: "2.1.88", [extra]: "x" };
      expect(machineReportSchema.safeParse({ ...report, programs: [program] }).success).toBe(false);
    }
  });

  it("a versao e so o numero: caminho, texto solto e quebra de linha ficam de fora", () => {
    const withVersion = (version: string) => machineReportSchema.safeParse({ ...report, programs: [{ program: "claude", state: "ready", version }] }).success;
    expect(withVersion("2.1.88")).toBe(true);
    expect(withVersion("2.1.88 (Claude Code)")).toBe(false);
    expect(withVersion("/home/ana/.local/bin/claude")).toBe(false);
    expect(withVersion("2.1.88\n")).toBe(false);
    expect(withVersion("1".repeat(33))).toBe(false);
    expect(machineReportSchema.safeParse({ ...report, appVersion: "C:\\Users\\ana" }).success).toBe(false);
  });

  it("o nome da maquina nao carrega caminho nem e-mail e cabe no limite", () => {
    const named = (name: string) => machineReportSchema.safeParse({ ...report, name }).success;
    expect(named("mesa-linux")).toBe(true);
    expect(named("MacBook da Ana (casa)")).toBe(true);
    expect(named("/home/ana")).toBe(false);
    expect(named("C:\\Users\\ana")).toBe(false);
    expect(named("ana@exemplo.com")).toBe(false);
    expect(named("")).toBe(false);
    expect(named("   ")).toBe(false);
    expect(named("a\nb")).toBe(false);
    expect(named("a".repeat(41))).toBe(false);
  });

  it("o sistema e de uma lista fechada", () => {
    expect(machineReportSchema.safeParse({ ...report, system: "linux" }).success).toBe(true);
    expect(machineReportSchema.safeParse({ ...report, system: "Linux 6.8 x86_64" }).success).toBe(false);
  });
});

describe("a maquina na leitura", () => {
  const machine = { id: ID, ...report, online: true, lastSeenAt: "2026-12-24T12:00:00.000Z" };

  it("e estrita: o que a API devolve e o que o relato trouxe, mais ligada e visto em", () => {
    expect(machineDtoSchema.parse(machine)).toEqual(machine);
    expect(machineDtoSchema.safeParse({ ...machine, extra: 1 }).success).toBe(false);
    expect(machinesSchema.parse({ machines: [machine] })).toEqual({ machines: [machine] });
    expect(machinesSchema.safeParse({ machines: [machine], extra: 1 }).success).toBe(false);
  });
});

describe("ligado ou desligado", () => {
  const now = new Date("2026-12-24T12:00:00.000Z");
  const seen = (secondsAgo: number) => new Date(now.getTime() - secondsAgo * 1000).toISOString();

  it("e um tempo so, contado do ultimo sinal", () => {
    expect(machineOnline(seen(0), now)).toBe(true);
    expect(machineOnline(seen(MACHINE_OFFLINE_AFTER_SECONDS), now)).toBe(true);
    expect(machineOnline(seen(MACHINE_OFFLINE_AFTER_SECONDS + 1), now)).toBe(false);
  });

  it("deixa passar tres batidas do app antes de dizer que desligou", () => {
    expect(MACHINE_OFFLINE_AFTER_SECONDS).toBeGreaterThanOrEqual(3 * 60);
  });
});
