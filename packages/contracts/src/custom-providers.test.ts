import { describe, expect, it } from "vitest";
import { customProviderAddress, isCustomProviderId } from "./custom-providers";
import { VAULT_KEY_NAMES } from "./vault";

describe("o endereço de um provedor da pessoa", () => {
  it.each([
    ["https://models.example.com/v1", "https://models.example.com/v1"],
    ["  https://Models.Example.com/v1/ ", "https://models.example.com/v1"],
    ["https://models.example.com", "https://models.example.com"],
    ["https://models.example.com:443/v1", "https://models.example.com/v1"],
    ["https://models.example.com/v1/chat/completions", "https://models.example.com/v1"],
    ["https://models.example.com./v1", "https://models.example.com/v1"],
  ])("aceita %s", (raw, saved) => {
    expect(customProviderAddress(raw)).toBe(saved);
  });

  it.each([
    "", "models.example.com/v1", "http://models.example.com/v1", "ftp://models.example.com", "https://models.example.com:8443/v1",
    "https://ana:senha@models.example.com/v1", "https://models.example.com/v1?key=1", "https://models.example.com/v1#a",
    "https://localhost/v1", "https://api/v1", "https://api.braid.svc.cluster.local/v1", "https://nas.lan/v1", "https://metadata.google.internal/",
    "https://127.0.0.1/v1", "https://2130706433/v1", "https://0x7f.1/v1", "https://169.254.169.254/latest", "https://[::1]/v1", "https://8.8.8.8/v1",
    `https://models.example.com/${"a".repeat(300)}`,
  ])("recusa %s", (raw) => {
    expect(customProviderAddress(raw)).toBeUndefined();
  });

  it("nenhum serviço do vault tem o começo reservado", () => {
    expect(VAULT_KEY_NAMES.filter(isCustomProviderId)).toEqual([]);
    expect(isCustomProviderId("custom-01abc")).toBe(true);
  });
});
