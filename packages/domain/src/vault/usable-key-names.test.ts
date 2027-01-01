import { expect, test } from "vitest";
import type { VaultKeyRecord } from "./ports/vault-key-store";
import { usableKeyNames } from "./usable-key-names";

const key = (name: string, slot: VaultKeyRecord["slot"], status: VaultKeyRecord["status"]): VaultKeyRecord => ({
  name, slot, status, lastFour: "1234", awaitingCheck: false, savedAt: new Date(0), checkedAt: null,
});

test("so a chave em vigor e aceita libera o servico; a que esta em conferencia ou foi recusada, nao", () => {
  const keys = [key("github", "current", "valid"), key("exa", "candidate", "checking"), key("composio", "current", "rejected"), key("composio", "candidate", "valid")];

  expect([...usableKeyNames(keys)]).toEqual(["github"]);
});
