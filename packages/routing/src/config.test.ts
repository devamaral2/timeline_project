import { describe, expect, it } from "vitest";
import { QUESTION_NAMES, ROUTING_CONFIG } from "./config";
import { ROUTING_SYSTEM_PROMPT, routingResponseSchema } from "./prompt";

describe("parametros da roteadora", () => {
  it("tem uma pergunta de sim ou nao por destino, e a certeza minima e 0,7", () => {
    expect(QUESTION_NAMES).toEqual(["query", "write", "config"]);
    expect(Object.keys(ROUTING_CONFIG.questions)).toEqual([...QUESTION_NAMES]);
    for (const [name, question] of Object.entries(ROUTING_CONFIG.questions)) {
      expect(Object.keys(question.criteria), name).toEqual(["yes", "no"]);
      expect(question.instructions.length, name).toBeGreaterThan(100);
      expect(ROUTING_SYSTEM_PROMPT).toContain(question.instructions);
    }
    expect(ROUTING_CONFIG.minCertainty).toBe(0.7);
  });

  it("o schema da resposta pede exatamente as perguntas do sistema", () => {
    const shape = routingResponseSchema.shape.answers.shape;
    expect(Object.keys(shape)).toEqual([...QUESTION_NAMES]);
    expect(routingResponseSchema.safeParse({ answers: { query: { choice: "talvez", probability: 1 }, write: {}, config: {} } }).success).toBe(false);
  });
});
