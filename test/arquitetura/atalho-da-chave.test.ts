import { describe, expect, it } from "vitest";
import { modelSettingsHref } from "../../apps/web/src/lib/agent-chat/model-settings";
import { providerSettingsPlace } from "../../packages/agents/src/custom-provider-catalog";

/**
 * O erro do modelo chega a tela como `<code>: <texto>`, e o atalho le no texto o lugar que o servidor disse (ADR 0098). Os dois lados
 * nao se importam: sem isto, mudar a frase de um deixaria o atalho do outro levando a tela errada.
 */
describe("o atalho do erro do modelo leva ao lugar que o texto diz", () => {
  it.each([
    ["groq", "/u/provedores"],
    ["custom-01a", "/u/conexoes"],
  ])("a chave de %s", (provider, href) => {
    expect(modelSettingsHref("u", "model_key_missing", `Salve a chave em ${providerSettingsPlace(provider)}.`)).toBe(href);
  });
});
