import { describe, expect, test } from "vitest";
import { DEPLOY_RUN_ID_PATTERN, deployTaskName } from "./deploy-runs";

describe("nome da tarefa de deploy", () => {
  test("é o horário do início no fuso das tarefas, com dia, mês, ano e segundos", () => {
    expect(deployTaskName(new Date("2026-12-04T13:00:05.000Z"))).toBe("Deploy braid 04/12/2026 10:00:05");
  });

  test("a virada do dia vale no fuso das tarefas, não em UTC", () => {
    expect(deployTaskName(new Date("2026-12-05T02:30:00.000Z"))).toBe("Deploy braid 04/12/2026 23:30:00");
    expect(deployTaskName(new Date("2027-01-01T03:00:00.000Z"))).toBe("Deploy braid 01/01/2027 00:00:00");
  });
});

describe("identidade da execução", () => {
  test("aceita o que o pipeline gera e recusa o que não cabe num caminho", () => {
    expect(DEPLOY_RUN_ID_PATTERN.test("2026-12-04T13-00-05Z-09a2a336f")).toBe(true);
    expect(DEPLOY_RUN_ID_PATTERN.test("")).toBe(false);
    expect(DEPLOY_RUN_ID_PATTERN.test("a/b")).toBe(false);
    expect(DEPLOY_RUN_ID_PATTERN.test("a".repeat(129))).toBe(false);
  });
});
