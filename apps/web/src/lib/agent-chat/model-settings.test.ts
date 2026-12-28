import { MODEL_RETIRED_CODE } from "@repo/contracts";
import { expect, test } from "vitest";
import { modelSettingsHref } from "./model-settings";

test("o atalho do erro leva à página que o texto cita", () => {
  expect(modelSettingsHref("u")).toBe("/u/provedores");
  expect(modelSettingsHref("u", "model_key_missing", "Salve a chave em Configurações → Provedores.")).toBe("/u/provedores");
  expect(modelSettingsHref("u", "model_key_missing", "Salve a chave em Configurações → Conexões.")).toBe("/u/conexoes");
  expect(modelSettingsHref("u", MODEL_RETIRED_CODE, "Escolha outro em Configurações → Agentes.")).toBe("/u/agentes");
});
