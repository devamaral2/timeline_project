import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LOCAL_CHAT_LIMITS } from "@repo/contracts/schemas";
import { describe, expect, test } from "vitest";
import { redactLocalChatReport, redactSecrets } from "./local-chat-redaction";

/**
 * Os casos que a API e o desktop (`apps/desktop/src/redaction.cpp`) leem do mesmo arquivo: as duas redacoes sao a mesma
 * (ADR 0032, item 10). Os textos vem em pedacos para nenhum parecer um segredo de verdade no repositorio.
 */
const cases = JSON.parse(
  readFileSync(join(__dirname, "../../../../../packages/contracts/src/tasks/local-chat-redaction.vectors.json"), "utf8"),
) as { input: string[]; expected: string[] }[];

describe("redactSecrets", () => {
  test.each(cases.map((item) => [item.input.join(""), item.expected.join("")]))("%j", (input, expected) => {
    expect(redactSecrets(input)).toBe(expected);
  });
});

describe("redactLocalChatReport", () => {
  const masked = (message: string) => redactLocalChatReport({ program: "claude", turns: [{ id: "t1", status: "running", message }] }).turns[0]?.message;

  // Os casos compartilhados com o desktop seguem validos com a mascara do sanitizador por cima.
  test.each(cases.map((item) => [item.input.join(""), item.expected.join("")]))("caso compartilhado %j", (input, expected) => {
    expect(masked(input)).toBe(expected);
  });

  test("a mascara do sanitizador esconde o que as regras do desktop nao pegam", () => {
    const cpf = ["529.982", ".247-25"].join("");
    const report = redactLocalChatReport({
      program: "claude",
      title: `CPF ${cpf}`,
      turns: [{
        id: "t1", status: "completed", message: `meu CPF é ${cpf}`, answer: `o PIN é ${["48", "21"].join("")}`,
        trace: [{ tool: "Read", summary: `cartão ${["4111 1111", " 1111 1111"].join("")}` }],
      }],
    });
    expect(report.title).toBe("CPF [REDACTED:cpf]");
    expect(report.turns[0]).toMatchObject({ message: "meu CPF é [REDACTED:cpf]", answer: "o PIN é [REDACTED:pin]" });
    expect(report.turns[0]?.trace?.[0]?.summary).toBe("cartão [REDACTED:card]");
  });

  test("a marca nunca passa o teto do campo", () => {
    const cpf = ["529.982", ".247-25"].join("");
    const title = `${"a".repeat(LOCAL_CHAT_LIMITS.titleChars - cpf.length - 1)} ${cpf}`;
    expect(redactLocalChatReport({ program: "claude", title, turns: [] }).title?.length).toBeLessThanOrEqual(LOCAL_CHAT_LIMITS.titleChars);
  });
});
