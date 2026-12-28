import type { ProviderDto } from "@repo/contracts/providers";
import type { VaultKeyDto } from "@repo/contracts/vault";
import { expect, test } from "vitest";
import {
  type SavedKey,
  savedKeys,
  vaultEntryPending,
  vaultKeyPlace,
  vaultServiceLabel,
  vaultStatusAnnouncements,
  vaultStatusLabel,
  vaultStatusTone,
  vaultWaitLabel,
} from "./labels";

const key = (patch: Partial<VaultKeyDto> = {}): VaultKeyDto => ({
  lastFour: "1234",
  status: "valid",
  checkFailed: false,
  savedAt: "2026-12-21T12:00:00.000Z",
  checkedAt: "2026-12-21T12:00:01.000Z",
  ...patch,
});

const entry = (patch: Partial<SavedKey> = {}): SavedKey => ({
  name: "openai",
  label: "OpenAI",
  current: null,
  candidate: null,
  ...patch,
});

test("nomes atuais em português e nome novo do contrato aparecendo como veio", () => {
  expect(vaultServiceLabel("openai")).toBe("OpenAI");
  expect(vaultServiceLabel("ai-memory")).toBe("ai-memory");
  // A lista de provedores cresce (#434): um nome sem rótulo não some nem quebra a tela.
  expect(vaultServiceLabel("groq")).toBe("groq");
});

test("a chave do Composio e a de um provedor da pessoa se salvam em Conexões; as demais, em Provedores", () => {
  expect(["composio", "custom-1", "openai", "groq"].map(vaultKeyPlace)).toEqual(["Conexões", "Conexões", "Provedores", "Provedores"]);
});

test("situação de uma chave: conferindo, válida, recusada e sem resposta", () => {
  expect(vaultStatusLabel(key({ status: "checking" }))).toBe("Conferindo…");
  expect(vaultStatusLabel(key({ status: "checking", checkFailed: true }))).toBe("Sem resposta do serviço");
  expect(vaultStatusLabel(key({ status: "valid" }))).toBe("Válida");
  expect(vaultStatusLabel(key({ status: "rejected" }))).toBe("Recusada");
  expect(vaultStatusTone("checking", true)).toBe("failed");
  expect(vaultStatusTone("checking", false)).toBe("checking");
  expect(vaultStatusTone("valid", false)).toBe("valid");
  expect(vaultStatusTone("rejected", false)).toBe("rejected");
});

test("só está pendente enquanto o worker ainda vai conferir", () => {
  expect(vaultEntryPending(entry({ candidate: key({ status: "checking" }) }))).toBe(true);
  expect(vaultEntryPending(entry({ candidate: key({ status: "checking", checkFailed: true }) }))).toBe(false);
  expect(vaultEntryPending(entry({ current: key({ status: "valid" }) }))).toBe(false);
  expect(vaultEntryPending(entry())).toBe(false);
});

test("espera do limite de gravação, em minutos", () => {
  expect(vaultWaitLabel(null)).toBe("um pouco");
  expect(vaultWaitLabel(20)).toBe("1 minuto");
  expect(vaultWaitLabel(61)).toBe("2 minutos");
  expect(vaultWaitLabel(1800)).toBe("30 minutos");
});

test("mudanças de situação viram anúncios para o leitor de tela", () => {
  const current = key({ status: "valid", lastFour: "1111" });
  expect(
    vaultStatusAnnouncements(
      [entry({ current, candidate: key({ status: "checking", lastFour: "2222" }) })],
      [entry({ current, candidate: key({ status: "rejected", lastFour: "2222" }) })],
    ),
  ).toEqual(["OpenAI: a chave nova foi recusada. A chave anterior continua valendo."]);

  expect(
    vaultStatusAnnouncements(
      [entry({ current, candidate: key({ status: "checking", lastFour: "2222" }) })],
      [entry({ current: key({ status: "valid", lastFour: "2222" }), candidate: null })],
    ),
  ).toEqual(["OpenAI: chave válida, termina em 2222."]);

  expect(
    vaultStatusAnnouncements(
      [entry({ current })],
      [entry({ current: key({ status: "rejected", lastFour: "1111" }) })],
    ),
  ).toEqual(["OpenAI: a chave em uso foi recusada pelo serviço."]);

  expect(vaultStatusAnnouncements([entry({ current })], [entry({ current })])).toEqual([]);
});

test("só o que foi salvo aparece: as chaves do vault e as dos provedores do catálogo, sem repetir e em ordem de nome", () => {
  const provider = (id: string, name: string, current: VaultKeyDto | null) => ({ id, name, current, candidate: null }) as ProviderDto;
  const saved = savedKeys(
    [{ name: "openai", current: key(), candidate: null }, { name: "exa", current: null, candidate: key({ status: "checking" }) }, { name: "github", current: null, candidate: null }],
    [provider("openai", "OpenAI", key()), provider("groq", "Groq", key({ lastFour: "9f0c" })), provider("xai", "xAI", null)],
  );
  expect(saved.map((item) => [item.name, item.label])).toEqual([["exa", "Exa"], ["groq", "Groq"], ["openai", "OpenAI"]]);
});
