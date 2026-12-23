import { expect, test } from "vitest";
import { ApiError } from "@/lib/api/authed-fetch";
import { ApiRequestError } from "@/lib/api/client-request";
import { freeRefusalText } from "./free-refusal";

const TEXT = "Você já usou os seus 10 pedidos grátis. Salve a chave de um provedor em Configurações → Modelos e agentes para continuar.";

test("a recusa por falta de pedidos grátis traz o texto do servidor, que diz o total", () => {
  expect(freeRefusalText(new ApiRequestError("forbidden", 403, "POST", "/x", "free_limit_reached", TEXT))).toBe(TEXT);
  expect(freeRefusalText(new ApiError(403, "x", "free_limit_reached", TEXT))).toBe(TEXT);
});

test("sem o texto do servidor, o do código ainda diz o motivo e o caminho", () => {
  expect(freeRefusalText(new ApiRequestError("forbidden", 403, "POST", "/x", "free_limit_reached"))).toContain("Modelos e agentes");
  expect(freeRefusalText(new ApiRequestError("forbidden", 403, "POST", "/x", "admin_only_model"))).toContain("administra o app");
});

test("qualquer outra falha não é recusa do uso grátis", () => {
  expect(freeRefusalText(new ApiRequestError("forbidden", 403, "POST", "/x"))).toBeUndefined();
  expect(freeRefusalText(new ApiRequestError("forbidden", 403, "POST", "/x", "sensitive_data", "texto"))).toBeUndefined();
  expect(freeRefusalText(new ApiRequestError("unavailable", 503, "POST", "/x"))).toBeUndefined();
  expect(freeRefusalText(new TypeError("Failed to fetch"))).toBeUndefined();
});
