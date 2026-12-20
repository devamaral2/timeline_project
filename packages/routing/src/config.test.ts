import { describe, expect, it } from "vitest";
import { QUESTION_NAMES, ROLE_QUESTION_NAMES, ROUTING_CONFIG } from "./config";
import { ROLE_SYSTEM_PROMPT, ROUTING_SYSTEM_PROMPT, ROUTING_WITH_ROLE_SYSTEM_PROMPT, roleResponseSchema, routingResponseSchema, routingWithRoleResponseSchema } from "./prompt";

describe("parametros da roteadora", () => {
  it("tem uma pergunta de sim ou nao por destino, e a certeza minima e 0,7", () => {
    expect(QUESTION_NAMES).toEqual(["query", "write", "config"]);
    expect(ROLE_QUESTION_NAMES).toEqual(["web", "code"]);
    expect(Object.keys(ROUTING_CONFIG.questions)).toEqual([...QUESTION_NAMES, ...ROLE_QUESTION_NAMES]);
    for (const [name, question] of Object.entries(ROUTING_CONFIG.questions)) {
      expect(Object.keys(question.criteria), name).toEqual(["yes", "no"]);
      expect(question.instructions.length, name).toBeGreaterThan(100);
      expect(ROUTING_WITH_ROLE_SYSTEM_PROMPT).toContain(question.instructions);
    }
    for (const name of QUESTION_NAMES) expect(ROUTING_SYSTEM_PROMPT).toContain(ROUTING_CONFIG.questions[name].instructions);
    for (const name of ROLE_QUESTION_NAMES) {
      expect(ROUTING_SYSTEM_PROMPT).not.toContain(`## ${name}`);
      expect(ROLE_SYSTEM_PROMPT).toContain(ROUTING_CONFIG.questions[name].instructions);
    }
    for (const name of QUESTION_NAMES) expect(ROLE_SYSTEM_PROMPT).not.toContain(`## ${name}`);
    expect(ROUTING_CONFIG.minCertainty).toBe(0.7);
  });

  it("o schema da resposta pede exatamente as perguntas do sistema", () => {
    const shape = routingResponseSchema.shape.answers.shape;
    expect(Object.keys(shape)).toEqual([...QUESTION_NAMES]);
    expect(Object.keys(routingWithRoleResponseSchema.shape.answers.shape)).toEqual([...QUESTION_NAMES, ...ROLE_QUESTION_NAMES]);
    expect(Object.keys(roleResponseSchema.shape.answers.shape)).toEqual([...ROLE_QUESTION_NAMES]);
    expect(routingResponseSchema.safeParse({ answers: { query: { choice: "talvez", probability: 1 }, write: {}, config: {} } }).success).toBe(false);
  });
});
