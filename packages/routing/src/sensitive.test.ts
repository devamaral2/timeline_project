import { describe, expect, it } from "vitest";
import { findSensitivePattern } from "./sensitive";

describe("findSensitivePattern", () => {
  it.each([
    ["Paga com o cartão 4111 1111 1111 1111, validade 12/29.", "card"],
    ["Meu CPF é 123.456.789-09.", "cpf"],
    ["API_KEY=sk-ant-fake-0000aaaa1111bbbb2222cccc", "api_key"],
    ["o token é ghp_FAKEexemplo1234567890abcdefABCDEF", "api_key"],
    ["-----BEGIN OPENSSH PRIVATE KEY----- abc -----END OPENSSH PRIVATE KEY-----", "private_key"],
    ["postgres://admin:SuperSecreta99@db.exemplo.invalid:5432/prod", "url_credentials"],
  ])("acha %s", (text, kind) => {
    expect(findSensitivePattern(text)).toBe(kind);
  });

  it.each([
    "O formato postgres://usuario:senha@host:5432/banco é o certo?",
    "Como configurar variáveis de ambiente? Tipo export API_KEY=<sua_chave>.",
    "Gera uma senha forte de 16 caracteres pra mim.",
    "Pedido 1234 5678 9012 3456 chegou?",
    "CPF 111.111.111-11 é válido?",
    "Reunião às 15h com 12 pessoas no dia 21/12/2026.",
  ])("deixa passar %s", (text) => {
    expect(findSensitivePattern(text)).toBeUndefined();
  });
});
