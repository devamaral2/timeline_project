/**
 * Fixtures do vault (#474): as respostas de `GET /api/ai/vault` e `PUT /api/ai/vault/:name`, validadas pelos schemas do
 * contrato, os corpos das recusas como a API os manda (`{ error, ...detalhes }`, que Provedores lê ao salvar) e os textos e funcoes da tela do web
 * (`lib/vault`), para o Android dizer o mesmo. Nenhuma chave de verdade aparece aqui: a API nunca devolve a chave.
 */
import type { ProviderDto } from "../../../packages/contracts/src/providers";
import { savedVaultEntrySchema, vaultSchema } from "../../../packages/contracts/src/schemas";
import {
  VAULT_KEY_MAX_LENGTH,
  VAULT_KEY_MIN_LENGTH,
  VAULT_KEY_NAMES,
  VAULT_NOT_READY_CODE,
  type VaultEntryDto,
  type VaultKeyDto,
  type VaultKeyName,
} from "../../../packages/contracts/src/vault";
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
} from "@/lib/vault/labels";
import { keyOwner } from "@/lib/providers/services";
import { VAULT_TEXTS } from "@/lib/vault/texts";

const SAVED_AT = "2026-12-10T12:00:00.000Z";
const CHECKED_AT = "2026-12-10T12:00:03.000Z";

const key = (status: VaultKeyDto["status"], lastFour: string | null = "a1b2", checkFailed = false): VaultKeyDto => ({
  lastFour,
  status,
  checkFailed,
  savedAt: SAVED_AT,
  checkedAt: status === "checking" ? null : CHECKED_AT,
});

const entry = (name: VaultKeyName, current: VaultKeyDto | null = null, candidate: VaultKeyDto | null = null): VaultEntryDto => ({
  name,
  current,
  candidate,
});

/** A lista na ordem do contrato, com as chaves pedidas e os demais servicos vazios. */
const list = (keys: Partial<Record<VaultKeyName, VaultEntryDto>> = {}, ready = true) =>
  vaultSchema.parse({ ready, keys: VAULT_KEY_NAMES.map((name) => keys[name] ?? entry(name)) });

/** Uma situacao de cada: valida, recusada, troca em andamento, nova recusada, sem resposta e chave curta. */
const MIXED = {
  openrouter: entry("openrouter", key("valid", "or01")),
  anthropic: entry("anthropic", key("rejected", "an02")),
  openai: entry("openai", key("valid", "oa03"), key("checking", "oa04")),
  composio: entry("composio", null, key("rejected", "co05")),
  exa: entry("exa", key("valid", "ex06"), key("checking", "ex07", true)),
  firecrawl: entry("firecrawl", key("valid", null)),
} as const;

/** A mesma lista depois de o worker responder a troca da OpenAI: a nova entrou em vigor. */
const SETTLED = { ...MIXED, openai: entry("openai", key("valid", "oa04")) } as const;

const REJECTED_SWAP = { ...MIXED, openai: entry("openai", key("valid", "oa03"), key("rejected", "oa04")) } as const;

const unknownName = () => {
  const base = list({ openrouter: entry("openrouter", key("valid")) });
  return { ...base, keys: [...base.keys, savedVaultEntrySchema.parse({ name: "mistral", current: key("valid", "mi08"), candidate: null })] };
};

/** Os textos sem argumento. `visitor` fica de fora: o app nao tem o visitante so leitura do web (ADR 0027). */
const plainTexts = Object.fromEntries(
  Object.entries(VAULT_TEXTS).filter(([name, value]) => typeof value === "string" && name !== "visitor"),
);

const cases = <Args extends unknown[]>(run: (...args: Args) => unknown, inputs: Args[]) =>
  inputs.map((args) => ({ args, result: run(...args) }));

const current = (value: VaultKeyDto | null, candidate: VaultKeyDto | null = null): SavedKey[] => [{ ...entry("openai", value, candidate), label: "OpenAI" }];

/** Um provedor do catálogo com a situação da chave; o catálogo inteiro é da fixture de Provedores. */
const provider = (id: string, name: string, inUse: VaultKeyDto | null = null, next: VaultKeyDto | null = null): ProviderDto => ({
  id, name, defaultModel: "", models: [], connected: inUse?.status === "valid", current: inUse, candidate: next,
});
const PROVIDERS = [provider("openai", "OpenAI", key("valid", "oa03")), provider("groq", "Groq", key("valid", "gr09")), provider("mistral", "Mistral", null, key("checking", "mi08")), provider("xai", "xAI"), provider("custom-01", "Modelos do Exemplo", key("valid", "cu10"))];

/** Cada mudanca de situacao que a tela do web anuncia, e duas que ela cala. */
const ANNOUNCEMENTS: [SavedKey[], SavedKey[]][] = [
  [current(null, key("checking")), current(null, key("rejected"))],
  [current(key("valid", "old1"), key("checking")), current(key("valid", "old1"), key("rejected"))],
  [current(null, key("rejected")), current(null, key("valid"))],
  [current(null, key("checking")), current(null, key("checking", "a1b2", true))],
  [current(null, key("rejected")), current(null, key("checking"))],
  [current(null, key("checking")), current(key("valid"))],
  [current(null, key("checking", null)), current(key("valid", null))],
  [current(key("valid", "old1"), key("checking")), current(key("valid"))],
  [current(key("valid")), current(key("rejected"))],
  [current(key("rejected")), current(key("valid"))],
  [current(key("valid")), current(key("checking"))],
  [current(key("valid")), current(key("valid"))],
  [[], current(key("valid"))],
];

const PLACES: [string][] = [["Provedores"], ["Conexões"]];

const STATUS_PAIRS: [VaultKeyDto["status"], boolean][] = [
  ["checking", false],
  ["checking", true],
  ["valid", false],
  ["rejected", false],
];

export function vaultFixtures() {
  return {
    "vault-empty": list(),
    "vault-mixed": list(MIXED),
    "vault-mixed-settled": list(SETTLED),
    "vault-mixed-swap-rejected": list(REJECTED_SWAP),
    "vault-unknown-name": unknownName(),
    "vault-not-ready": list({}, false),
    /** O que o `PUT` devolve (202): a chave nova na fila da conferencia. */
    "vault-saved": savedVaultEntrySchema.parse(entry("openrouter", null, key("checking", "z9z9"))),
    "vault-saved-accepted": list({ openrouter: entry("openrouter", key("valid", "z9z9")) }),
    "vault-saved-rejected": list({ openrouter: entry("openrouter", null, key("rejected", "z9z9")) }),
    "vault-saved-pending": list({ openrouter: entry("openrouter", null, key("checking", "z9z9")) }),
    /** A chave do Composio, salva pela tela Conexoes. */
    "vault-saved-composio": savedVaultEntrySchema.parse(entry("composio", null, key("checking", "co05"))),
    "vault-composio-valid": list({ composio: entry("composio", key("valid", "co05")) }),
    /** A troca da chave do Composio: a nova confere e depois vale. */
    "vault-composio-swapping": list({ composio: entry("composio", key("valid", "co05"), key("checking", "co06")) }),
    "vault-composio-swap-saved": savedVaultEntrySchema.parse(entry("composio", key("valid", "co05"), key("checking", "co06"))),
    "vault-composio-swapped": list({ composio: entry("composio", { ...key("valid", "co06"), savedAt: CHECKED_AT }) }),
    /** A chave do Composio que valia e o servico passou a recusar. */
    "vault-composio-refused": list({ composio: entry("composio", key("rejected", "co05")) }),
    "vault-refusal-invalid": { error: "Envie só \"value\": a chave, de 8 a 4096 caracteres, sem espaços nem acentos." },
    "vault-refusal-limit": { error: "Muitas chaves salvas na última hora. Tente de novo mais tarde.", retryAfterSeconds: 1800 },
    "vault-refusal-limit-without-wait": { error: "Muitas chaves salvas na última hora. Tente de novo mais tarde." },
    "vault-refusal-not-ready": { error: "Não dá para salvar chaves agora. Avise quem administra o app.", code: VAULT_NOT_READY_CODE },
    "vault-texts": {
      plain: plainTexts,
      limits: { min: VAULT_KEY_MIN_LENGTH, max: VAULT_KEY_MAX_LENGTH },
      lastFour: cases(VAULT_TEXTS.lastFour, [["a1b2"]]),
      currentLine: cases(VAULT_TEXTS.currentLine, [["Válida"]]),
      candidateLine: cases(VAULT_TEXTS.candidateLine, [
        ["termina em a1b2", "Conferindo…"],
        [null, "Recusada"],
      ]),
      currentRejected: cases(VAULT_TEXTS.currentRejected, PLACES),
      candidateRejected: cases(VAULT_TEXTS.candidateRejected, PLACES),
      checkFailed: cases(VAULT_TEXTS.checkFailed, PLACES),
      checkFailedKeepingPrevious: cases(VAULT_TEXTS.checkFailedKeepingPrevious, PLACES),
    },
    "vault-labels": {
      savedKeys: cases(savedKeys, [[list(MIXED).keys, PROVIDERS], [list().keys, []]]),
      serviceLabel: cases(vaultServiceLabel, [...VAULT_KEY_NAMES, "mistral"].map((name) => [name] as [string])),
      keyPlace: cases(vaultKeyPlace, [["composio"], ["custom-01"], ["openai"], ["exa"]]),
      keyOwner: cases(keyOwner, [["composio", "Composio"], ["anthropic", "Anthropic"], ["opencode-go", "OpenCode Go"], ["mistral", "Mistral"]]),
      statusLabel: cases((status: VaultKeyDto["status"], checkFailed: boolean) => vaultStatusLabel({ status, checkFailed }), STATUS_PAIRS),
      statusTone: cases(vaultStatusTone, STATUS_PAIRS),
      entryPending: cases(vaultEntryPending, [
        [entry("openai")],
        [entry("openai", key("valid"))],
        [entry("openai", key("checking"))],
        [entry("openai", key("checking", "a1b2", true))],
        [entry("openai", key("valid"), key("checking"))],
        [entry("openai", key("valid"), key("rejected"))],
      ]),
      waitLabel: cases(vaultWaitLabel, [[null], [1], [60], [61], [1800], [3600]]),
      announcements: cases(vaultStatusAnnouncements, ANNOUNCEMENTS),
    },
  };
}
