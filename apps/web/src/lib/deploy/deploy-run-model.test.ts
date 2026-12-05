import { describe, expect, it } from "vitest";
import type { DeployRunSnapshot, DeploySession, DeployStep, DeployStepState } from "@repo/contracts";
import {
  deployDurationLabel,
  deployFailure,
  deployProgress,
  deployRunStatusLabel,
  deployRunFacts,
  deploySessionDurationMs,
  deploySessionProgress,
  deploySessionState,
  deploySessionStateLabel,
  deployStartedLine,
  deployStepDurationMs,
  deployStepStateLabel,
  isDeployRunning,
  openSessionId,
  selectedStepId,
} from "./deploy-run-model";

const at = (time: string) => `2026-12-04T${time}.000Z`;

function step(id: string, state: DeployStepState, extra: Partial<DeployStep> = {}): DeployStep {
  return { id, name: id, state, light: false, startedAt: null, finishedAt: null, note: null, logBytes: 0, ...extra };
}

const session = (id: string, steps: DeployStep[]): DeploySession => ({ id, title: id, steps });

function run(sessions: DeploySession[], extra: Partial<DeployRunSnapshot> = {}): DeployRunSnapshot {
  return {
    commit: "09a2a336f1c0d5e8b7a6f5e4d3c2b1a098765432", message: "Merge pull request #248", trigger: "timer",
    startedAt: at("13:00:05"), finishedAt: null, status: "running", conclusion: null, sessions, ...extra,
  };
}

describe("rótulos dos estados", () => {
  it("a etapa tem sete estados, cada um com a sua palavra", () => {
    const states: DeployStepState[] = ["pending", "running", "passed", "failed", "stopped", "warning", "skipped"];
    expect(states.map(deployStepStateLabel)).toEqual(["na fila", "executando", "feito", "falhou", "interrompida", "aviso", "pulada"]);
  });

  it("a sessão tem cinco estados", () => {
    expect((["failed", "running", "stopped", "passed", "pending"] as const).map(deploySessionStateLabel)).toEqual(["falhou", "executando", "interrompida", "feito", "na fila"]);
  });
});

describe("status da execução no cabeçalho", () => {
  it("o status do agente solto à direita: Executando, Concluído, Falhou e Interrompido", () => {
    expect((["running", "completed", "failed", "interrupted"] as const).map(deployRunStatusLabel)).toEqual(["Executando", "Concluído", "Falhou", "Interrompido"]);
  });
});

describe("estado da sessão a partir das etapas", () => {
  it.each<[string, DeployStepState[], string]>([
    ["falhou se alguma falhou, mesmo com outra rodando", ["passed", "failed", "running"], "failed"],
    ["falhou se alguma falhou e as outras foram interrompidas", ["failed", "stopped"], "failed"],
    ["executando se alguma roda e nenhuma falhou", ["passed", "running", "pending"], "running"],
    ["feito se todas terminaram sem falha, com aviso e puladas", ["passed", "warning", "skipped"], "passed"],
    ["interrompida (terminal) com uma só etapa interrompida", ["stopped"], "stopped"],
    ["interrompida se há etapa interrompida, mesmo com outras na fila ou feitas", ["passed", "stopped", "pending"], "stopped"],
    ["executando ganha da interrompida", ["stopped", "running"], "running"],
    ["na fila se ainda há etapa por começar", ["passed", "pending"], "pending"],
    ["na fila se nenhuma começou", ["pending", "pending"], "pending"],
    ["na fila sem etapas", [], "pending"],
  ])("%s", (_name, states, expected) => {
    expect(deploySessionState(session("g", states.map((state, index) => step(`s${index}`, state))))).toBe(expected);
  });
});

describe("sessão aberta por padrão", () => {
  it("a que falhou vem aberta, mesmo havendo outra rodando", () => {
    const sessions = [session("a", [step("x", "running")]), session("b", [step("y", "failed")])];
    expect(openSessionId(sessions)).toBe("b");
  });

  it("senão a que roda", () => {
    const sessions = [session("a", [step("x", "passed")]), session("b", [step("y", "running")]), session("c", [step("z", "pending")])];
    expect(openSessionId(sessions)).toBe("b");
  });

  it("sem falha nem execução, nenhuma vem aberta", () => {
    expect(openSessionId([session("a", [step("x", "passed")]), session("b", [step("y", "pending")])])).toBeNull();
  });
});

describe("etapa escolhida por padrão numa sessão", () => {
  it("a que falhou", () => {
    expect(selectedStepId(session("g", [step("a", "passed"), step("b", "running"), step("c", "failed")]))).toBe("c");
  });

  it("senão a que roda (a primeira, quando várias rodam juntas)", () => {
    expect(selectedStepId(session("g", [step("a", "passed"), step("b", "running"), step("c", "running")]))).toBe("b");
  });

  it("senão a última", () => {
    expect(selectedStepId(session("g", [step("a", "passed"), step("b", "passed")]))).toBe("b");
  });

  it("sessão sem etapas não escolhe nenhuma", () => {
    expect(selectedStepId(session("g", []))).toBeNull();
  });
});

describe("andamento", () => {
  it("conta como terminada toda etapa que não está na fila nem executando", () => {
    const snapshot = run([
      session("a", [step("1", "passed"), step("2", "warning"), step("3", "skipped")]),
      session("b", [step("4", "failed"), step("5", "stopped"), step("6", "running"), step("7", "pending")]),
    ]);
    expect(deployProgress(snapshot)).toEqual({ done: 5, total: 7, label: "5 de 7 etapas" });
  });

  it("uma etapa só é singular", () => {
    expect(deployProgress(run([session("a", [step("1", "running")])])).label).toBe("0 de 1 etapa");
  });
});

describe("andamento da sessão", () => {
  it("conta as etapas que terminaram sobre o total, como o andamento da execução conta", () => {
    const steps = [step("1", "passed"), step("2", "warning"), step("3", "failed"), step("4", "running"), step("5", "pending")];
    expect(deploySessionProgress(session("a", steps))).toEqual({ done: 3, total: 5 });
  });

  it("sem etapas não há nada feito", () => {
    expect(deploySessionProgress(session("a", []))).toEqual({ done: 0, total: 0 });
  });
});

describe("durações", () => {
  it.each([
    [0, "0 s"], [42_000, "42 s"], [65_000, "1 min 05 s"], [600_000, "10 min 00 s"], [3_725_000, "1 h 02 min"],
  ])("%i ms vira %s", (ms, label) => {
    expect(deployDurationLabel(ms)).toBe(label);
  });

  const now = new Date(at("13:10:00"));

  it("a etapa que terminou dura do começo ao fim", () => {
    expect(deployStepDurationMs(step("a", "passed", { startedAt: at("13:00:10"), finishedAt: at("13:00:52") }), now)).toBe(42_000);
  });

  it("a etapa que roda dura até agora", () => {
    expect(deployStepDurationMs(step("a", "running", { startedAt: at("13:09:00") }), now)).toBe(60_000);
  });

  it("a etapa que não começou não tem duração", () => {
    expect(deployStepDurationMs(step("a", "pending"), now)).toBeNull();
  });

  it("a sessão dura do primeiro começo ao último fim", () => {
    const s = session("g", [
      step("a", "passed", { startedAt: at("13:00:10"), finishedAt: at("13:00:20") }),
      step("b", "passed", { startedAt: at("13:00:12"), finishedAt: at("13:01:10") }),
    ]);
    expect(deploySessionDurationMs(s, now)).toBe(60_000);
  });

  it("a sessão com etapa rodando dura até agora, e a que não começou não tem duração", () => {
    const running = session("g", [step("a", "passed", { startedAt: at("13:08:00"), finishedAt: at("13:08:30") }), step("b", "running", { startedAt: at("13:08:10") })]);
    expect(deploySessionDurationMs(running, now)).toBe(120_000);
    expect(deploySessionDurationMs(session("g", [step("a", "pending")]), now)).toBeNull();
  });
});

describe("a execução em andamento", () => {
  it("só relê enquanto o pipeline roda", () => {
    expect(isDeployRunning(run([], { status: "running" }))).toBe(true);
    for (const status of ["completed", "failed", "interrupted"] as const) expect(isDeployRunning(run([], { status }))).toBe(false);
  });
});

describe("Informações", () => {
  it("o commit sai curto, com a mensagem, e o disparo e o destino em palavras", () => {
    const facts = deployRunFacts(run([session("p", [step("mobile", "passed"), step("deploy", "pending")])]));
    expect(facts).toEqual({ commit: "09a2a336f", message: "Merge pull request #248", trigger: "automático, a cada 2 minutos", destination: "braid-deploy", mobileTests: "sim" });
  });

  it("disparo manual, sem etapa do mobile e sem etapa de deploy", () => {
    const facts = deployRunFacts(run([session("p", [step("lint", "passed")])], { trigger: "manual" }));
    expect(facts).toMatchObject({ trigger: "manual", destination: "—", mobileTests: "não" });
  });
});

describe("a linha do começo", () => {
  const clock = (instant: string) => (instant === at("13:00:05") ? "10:00" : "10:09");

  it("diz só a hora em que começou, enquanto roda ou depois de implantar", () => {
    expect(deployStartedLine(run([session("p", [step("deploy", "running")])]), clock)).toBe("Começou às 10:00");
    expect(deployStartedLine(run([session("p", [step("deploy", "passed")])], { status: "completed", finishedAt: at("13:09:00") }), clock)).toBe("Começou às 10:00");
  });

  it("falhou antes do deploy: diz quando parou e que nada foi implantado", () => {
    const snapshot = run([session("p", [step("deploy", "skipped")])], { status: "failed", finishedAt: at("13:09:00") });
    expect(deployStartedLine(snapshot, clock)).toBe("Começou às 10:00 e parou às 10:09. Nada foi implantado.");
  });

  it("falhou na própria etapa do deploy: não afirma que nada foi implantado", () => {
    const snapshot = run([session("p", [step("deploy", "failed")])], { status: "failed", finishedAt: at("13:09:00") });
    expect(deployStartedLine(snapshot, clock)).toBe("Começou às 10:00 e parou às 10:09.");
  });
});

describe("Falha", () => {
  it("só existe quando o deploy falhou, com a conclusão, a etapa e o aviso do timer", () => {
    const failed = run([session("g", [step("unit", "failed", { name: "Testes unit" })])], {
      status: "failed", conclusion: "Os testes falharam: nada foi publicado nem implantado.",
    });
    expect(deployFailure(failed)).toEqual({
      conclusion: "Os testes falharam: nada foi publicado nem implantado.",
      stepName: "Testes unit",
      timerNotice: "O commit ficou marcado como falho: o timer não repete até a main mudar.",
    });
  });

  it("sem conclusão do pipeline, a falha ainda aparece, sem frase", () => {
    expect(deployFailure(run([], { status: "failed" }))).toMatchObject({ conclusion: null, stepName: null });
  });

  it("execução em andamento, concluída ou interrompida não tem falha", () => {
    for (const status of ["running", "completed", "interrupted"] as const) expect(deployFailure(run([], { status }))).toBeNull();
  });
});
