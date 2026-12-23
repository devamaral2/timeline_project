import { expect, test } from "vitest";
import { ApiError } from "@/lib/api/authed-fetch";
import { ApiRequestError } from "@/lib/api/client-request";
import { ERROR_TEXTS, explainedByServer, failedRequestText, isModelSettingsFailure, startFailureCode, startFailureText } from "./chat-failures";

const FREE_CODES = ["free_limit_reached", "free_step_limit", "free_unavailable", "admin_only_model"] as const;
const SERVER_TEXT = "Você já usou os seus 10 pedidos grátis. Salve a chave de um provedor em Configurações → Modelos e agentes para continuar.";

test.each(FREE_CODES)("o erro do uso grátis %s leva ao atalho de Modelos e agentes, como os erros do modelo da pessoa", (code) => {
  expect(isModelSettingsFailure(code)).toBe(true);
  expect(explainedByServer(code)).toBe(true);
  // Sem o texto do servidor, o do código ainda diz o motivo e o caminho.
  expect(ERROR_TEXTS[code]).toContain("Modelos e agentes");
  expect(failedRequestText(code, undefined)).toBe(ERROR_TEXTS[code]);
  expect(failedRequestText(code, "texto do servidor")).toBe("texto do servidor");
});

test("a recusa 403 do pedido sem vaga vira o erro próprio, com o texto do servidor (que traz o total)", () => {
  const refusal = new ApiRequestError("forbidden", 403, "POST", "/api/requests", "free_limit_reached", SERVER_TEXT);
  expect(startFailureCode(refusal)).toBe("free_limit_reached");
  expect(startFailureText(refusal)).toBe(SERVER_TEXT);
  // O mesmo vindo direto do fetch, sem a tradução em `ApiRequestError`.
  const raw = new ApiError(403, "POST /api/requests -> 403", "free_limit_reached", SERVER_TEXT);
  expect(startFailureCode(raw)).toBe("free_limit_reached");
});

test("o modelo do app que só o administrador usa recusa com o próprio código, não como falta de permissão", () => {
  const refusal = new ApiRequestError("forbidden", 403, "POST", "/api/requests", "admin_only_model", "Este modelo só vale para quem administra o app.");
  expect(startFailureCode(refusal)).toBe("admin_only_model");
  // Um 403 sem código segue sendo falta de permissão.
  expect(startFailureCode(new ApiRequestError("forbidden", 403, "POST", "/api/requests"))).toBe("forbidden");
});

test("o teto de pedidos em andamento tem codigo proprio, com o texto do servidor, e nao parece falha de conexao", () => {
  const text = "Você já tem 10 pedidos em andamento. Espere um deles terminar, ou cancele algum, e tente de novo.";
  const refusal = new ApiError(429, "POST /api/requests -> 429", "open_run_limit", text);
  expect(startFailureCode(refusal)).toBe("open_run_limit");
  expect(startFailureText(refusal)).toBe(text);
  expect(isModelSettingsFailure("open_run_limit")).toBe(false);
});
