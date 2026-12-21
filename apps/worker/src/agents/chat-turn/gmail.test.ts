import { afterEach, describe, expect, test, vi } from "vitest";
import { GmailNotConfiguredError } from "../gmail-capability/gmail-capability";
import type { RunKeys } from "../run-keys/run-keys";
import { personGmailPort } from "./gmail";

afterEach(() => vi.unstubAllEnvs());

describe("o Gmail do modo modelo", () => {
  test("quem nao tem chave do Composio e nao e o dono nao usa a chave da instalacao", async () => {
    vi.stubEnv("COMPOSIO_API_KEY", "ck_da_instalacao_de_mentira");
    const keys = { get: async () => undefined, mask: { add: () => undefined } } as unknown as RunKeys;

    await expect(personGmailPort(keys, { shared: false }).execute("bia", "GMAIL_FETCH_EMAILS", {})).rejects.toBeInstanceOf(GmailNotConfiguredError);
  });
});
