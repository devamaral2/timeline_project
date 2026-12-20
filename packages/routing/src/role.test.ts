import { describe, expect, it } from "vitest";
import type { RoutingAnswer } from "./answer";
import { decideRole } from "./role";

/** Uma resposta com a probabilidade da escolha dada: confianca = 2p - 1, certa acima de 0,7 (p > 0,85). */
const answer = (choice: "yes" | "no", probability: number): RoutingAnswer => ({
  choice,
  probability,
  confidence: Math.max(0, 2 * probability - 1),
});
const sureYes = answer("yes", 0.99);
const sureNo = answer("no", 0.99);
const guessYes = answer("yes", 0.6);
const guessNo = answer("no", 0.6);

describe("decideRole: a tabela do ADR 0051", () => {
  it.each([
    ["code sim certo, web nao certo", { code: sureYes, web: sureNo }, "coder"],
    ["code sim certo, web sim certo: o coder contem o researcher", { code: sureYes, web: sureYes }, "coder"],
    ["code sim certo, web em duvida", { code: sureYes, web: guessNo }, "coder"],
    ["code sim certo, sem a resposta de web", { code: sureYes }, "coder"],
    ["web sim certo, code nao certo", { web: sureYes, code: sureNo }, "researcher"],
    ["web sim certo, code em duvida", { web: sureYes, code: guessNo }, "researcher"],
    ["web sim certo, code sim em duvida", { web: sureYes, code: guessYes }, "researcher"],
    ["web e code nao certos", { web: sureNo, code: sureNo }, "organizador"],
  ] as const)("%s -> %s", (_name, answers, role) => {
    expect(decideRole(answers)).toEqual({ role, source: "jev" });
  });

  it.each([
    ["web nao certo, code nao em duvida", { web: sureNo, code: guessNo }],
    ["web nao em duvida, code nao certo", { web: guessNo, code: sureNo }],
    ["web sim em duvida, code nao certo", { web: guessYes, code: sureNo }],
    ["code sim em duvida", { web: sureNo, code: guessYes }],
    ["so a resposta de web, nao certa", { web: sureNo }],
    ["so a resposta de code, nao certa", { code: sureNo }],
    ["sem resposta nenhuma (roteadora fora do ar)", {}],
  ] as const)("na duvida (%s) e o researcher, com a origem fallback", (_name, answers) => {
    expect(decideRole(answers)).toEqual({ role: "researcher", source: "fallback" });
  });

  it("a certeza e a de sempre: a confianca de 0,7 exatos ainda nao e certa", () => {
    // p = 0,85 -> confianca 0,7 (a ordem de calculo pode deixar 0,6999...): nunca estritamente acima.
    expect(decideRole({ web: answer("no", 0.85), code: answer("no", 0.85) })).toEqual({ role: "researcher", source: "fallback" });
    expect(decideRole({ web: answer("no", 0.86), code: answer("no", 0.86) })).toEqual({ role: "organizador", source: "jev" });
  });
});
