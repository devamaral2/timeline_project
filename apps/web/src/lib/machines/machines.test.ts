import type { MachineDto } from "@repo/contracts";
import { describe, expect, test } from "vitest";
import { machineFixture } from "@/test/fake-api/machines";
import { CLAUDE_CODE_PROVIDER, companiesOf, PROVIDERS_FIXTURE } from "@/test/fake-api/requests";
import { claudeOnHost, localWays, machineRow, SERVICE_PROGRAM, seenText, servicesWithLocalProgram, wayText } from "./machines";

const NOW = new Date("2026-12-24T12:00:00.000Z");
const seen = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();

const desk = (overrides: Partial<MachineDto> = {}) => machineFixture(overrides);
const laptop = machineFixture({
  id: "00000000-0000-4000-8000-000000000002",
  name: "notebook",
  programs: [{ program: "claude", state: "signed_out", version: "2.1.88" }, { program: "codex", state: "missing", version: null }],
});

describe("as vias locais de um programa", () => {
  test("um serviço por programa: Claude na Anthropic, OpenCode no OpenCode e Codex na OpenAI", () => {
    expect(SERVICE_PROGRAM).toEqual({ anthropic: "claude", opencode: "opencode", openai: "codex" });
  });

  test("pronto, sem conta e não instalado vêm de cada computador ligado que fala do programa", () => {
    expect(localWays("claude", [desk(), laptop]).map(({ machineName, state, command }) => ({ machineName, state, command }))).toEqual([
      { machineName: "mesa-linux", state: "ready", command: null },
      { machineName: "notebook", state: "signed_out", command: "claude auth login" },
    ]);
    expect(localWays("codex", [desk(), laptop]).map(({ state, command }) => ({ state, command }))).toEqual([{ state: "missing", command: null }]);
    expect(localWays("opencode", [desk(), laptop])).toEqual([]);
  });

  test("o comando de entrar é o oficial de cada programa", () => {
    const signedOut = (program: "claude" | "opencode" | "codex") =>
      localWays(program, [desk({ programs: [{ program, state: "signed_out", version: "1.0.0" }] })])[0]?.command;
    expect(signedOut("claude")).toBe("claude auth login");
    expect(signedOut("opencode")).toBe("opencode auth login");
    expect(signedOut("codex")).toBe("codex login");
  });

  test("o computador desligado vira só 'desligado', com o último sinal, e vai depois dos ligados", () => {
    const off = desk({ id: "00000000-0000-4000-8000-000000000003", name: "antigo", online: false, lastSeenAt: seen(130) });
    const ways = localWays("claude", [off, laptop, desk()]);
    expect(ways.map((way) => [way.machineName, way.state])).toEqual([["notebook", "signed_out"], ["mesa-linux", "ready"], ["antigo", "off"]]);
    expect(ways[2]?.command).toBeNull();
  });

  test("sem nenhum computador não há via", () => {
    expect(localWays("claude", [])).toEqual([]);
    expect(servicesWithLocalProgram([])).toEqual([]);
  });

  test("só o programa pronto num computador ligado liga o serviço", () => {
    expect(servicesWithLocalProgram([desk(), laptop])).toEqual(["anthropic"]);
    expect(servicesWithLocalProgram([laptop])).toEqual([]);
    expect(servicesWithLocalProgram([desk({ online: false })])).toEqual([]);
    expect(servicesWithLocalProgram([desk({ programs: [{ program: "codex", state: "ready", version: "0.180.0" }, { program: "opencode", state: "ready", version: "2.6.3" }] })]))
      .toEqual(["opencode", "openai"]);
  });
});

describe("os textos de uma via", () => {
  const way = (machine: MachineDto, program: "claude" | "codex" = "claude") => localWays(program, [machine])[0]!;

  test("cada situação diz o que a pessoa precisa saber", () => {
    expect(wayText(way(desk()), NOW)).toBe("No mesa-linux, conectado agora");
    expect(wayText(way(laptop), NOW)).toBe("No notebook, entre na conta pelo terminal");
    expect(wayText(way(laptop, "codex"), NOW)).toBe("Não instalado no notebook");
    expect(wayText(way(desk({ online: false, lastSeenAt: seen(5) })), NOW)).toBe("No mesa-linux, desligado, visto há 5 min");
  });
});

describe("visto há", () => {
  test("minutos, horas e dias, no singular quando é um", () => {
    expect(seenText(seen(0), NOW)).toBe("visto agora há pouco");
    expect(seenText(seen(4), NOW)).toBe("visto há 4 min");
    expect(seenText(seen(60), NOW)).toBe("visto há 1 h");
    expect(seenText(seen(60 * 23 + 59), NOW)).toBe("visto há 23 h");
    expect(seenText(seen(60 * 24), NOW)).toBe("visto há 1 dia");
    expect(seenText(seen(60 * 24 * 3), NOW)).toBe("visto há 3 dias");
  });

  test("um relógio adiantado não vira tempo negativo", () => {
    expect(seenText(seen(-10), NOW)).toBe("visto agora há pouco");
  });
});

describe("a linha de um computador", () => {
  test("ligado: sistema, versão do app e a situação de cada programa que ele falou", () => {
    expect(machineRow(laptop, NOW)).toEqual({
      id: laptop.id, name: "notebook", os: "Linux", appVersion: "App 0.4.2", online: true, status: "Ligado",
      programs: ["Claude: sem conta", "Codex: não instalado"],
    });
  });

  test("desligado: diz desde quando não dá sinal", () => {
    expect(machineRow(desk({ online: false, lastSeenAt: seen(180) }), NOW)).toMatchObject({ online: false, status: "Desligado, visto há 3 h" });
  });
});

test("o Claude do computador que roda o app está ligado quando a lista de modelos o oferece", () => {
  expect(claudeOnHost(companiesOf(PROVIDERS_FIXTURE))).toBe(false);
  expect(claudeOnHost(companiesOf([...PROVIDERS_FIXTURE, CLAUDE_CODE_PROVIDER]))).toBe(true);
});
