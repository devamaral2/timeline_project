/**
 * Fixtures dos outros provedores de Conexões (ADR 0098): as respostas de `/api/ai/custom-providers`, validadas pelos schemas do
 * contrato, as recusas como a API as manda, e os textos e as regras da seção do web (`lib/connections/custom-providers`), para o
 * Android dizer o mesmo.
 */
import {
  CUSTOM_PROVIDER_ERROR_CODES, CUSTOM_PROVIDER_ERROR_MESSAGES, CUSTOM_PROVIDER_LABEL, type CustomProviderDto, customProviderAddress, MAX_CUSTOM_MODEL_ID, MAX_CUSTOM_MODEL_NAME,
  MAX_CUSTOM_PROVIDER_ADDRESS, MAX_CUSTOM_PROVIDER_MODELS, MAX_CUSTOM_PROVIDER_NAME, MAX_CUSTOM_PROVIDERS,
} from "../../../packages/contracts/src/custom-providers";
import { customProviderSchema, customProvidersSchema, savedVaultEntrySchema } from "../../../packages/contracts/src/schemas";
import type { VaultKeyDto } from "../../../packages/contracts/src/vault";
import { modelSettingsHref } from "@/lib/agent-chat/model-settings";
import {
  CUSTOM_PROVIDER_TEXTS, type CustomProviderDraft, customProviderFailure, customProviderStatus, customProviderSummary, draftInput, draftProblem,
} from "@/lib/connections/custom-providers";

const SAVED_AT = "2026-12-27T12:00:00.000Z";
const key = (status: VaultKeyDto["status"], lastFour = "a1b2", checkFailed = false): VaultKeyDto => ({
  lastFour, status, checkFailed, savedAt: SAVED_AT, checkedAt: status === "checking" ? null : SAVED_AT,
});

const provider = (patch: Partial<CustomProviderDto> = {}): CustomProviderDto => customProviderSchema.parse({
  id: "custom-01", name: "Modelos do Exemplo", baseUrl: "https://modelos.exemplo.com/v1", models: [{ id: "glimmer", name: "Glimmer" }, { id: "outro", name: "outro" }],
  connected: false, current: null, candidate: null, ...patch,
});
const list = (providers: CustomProviderDto[], ready = true) => customProvidersSchema.parse({ ready, providers });

const CONNECTED = provider({ connected: true, current: key("valid") });

const draft = (patch: Partial<CustomProviderDraft> = {}): CustomProviderDraft => ({
  name: "Modelos do Exemplo", address: "https://modelos.exemplo.com/v1", models: [{ id: "glimmer", name: "Glimmer" }], key: "sk-0123456789", ...patch,
});

const cases = <Args extends unknown[]>(run: (...args: Args) => unknown, inputs: Args[]) => inputs.map((args) => ({ args, result: run(...args) ?? null }));

const ADDRESSES = [
  "https://modelos.exemplo.com/v1", " https://modelos.exemplo.com/v1/ ", "https://modelos.exemplo.com", "https://modelos.exemplo.com:443/v1", "https://modelos.exemplo.com/v1/chat/completions",
  "HTTPS://Modelos.Exemplo.com/v1", "https://modelos.café.com/v1", "", "modelos.exemplo.com/v1", "http://modelos.exemplo.com/v1", "https://modelos.exemplo.com:8443/v1", "https://ana:senha@modelos.exemplo.com/v1",
  "https://modelos.exemplo.com/v1?a=1", "https://modelos.exemplo.com/v1#a", "https://localhost/v1", "https://api.localhost/v1", "https://roteador.lan/v1", "https://api.default.svc/v1", "https://10.0.0.1/v1",
  "https://[::1]/v1", "https://modelos/v1", `https://modelos.exemplo.com/${"a".repeat(MAX_CUSTOM_PROVIDER_ADDRESS)}`,
];

const DRAFTS: [CustomProviderDraft, boolean][] = [
  [draft(), false],
  [draft({ name: "  " }), false],
  [draft({ address: "http://modelos.exemplo.com" }), false],
  [draft({ address: "", key: "" }), true],
  [draft({ models: [{ id: " ", name: "" }] }), false],
  [draft({ models: [{ id: "glimmer", name: "" }, { id: "", name: "Sem identificador" }] }), false],
  [draft({ models: [{ id: "glimmer", name: "" }, { id: "", name: "" }] }), false],
  [draft({ models: [{ id: "com espaço", name: "" }] }), false],
  [draft({ key: "curta" }), false],
];

const STATUSES = [
  provider(),
  provider({ candidate: key("checking") }),
  provider({ candidate: key("checking", "a1b2", true) }),
  provider({ candidate: key("rejected") }),
  CONNECTED,
  provider({ connected: true, current: key("valid"), candidate: key("checking", "c3d4") }),
  provider({ connected: true, current: key("valid"), candidate: key("checking", "c3d4", true) }),
  provider({ connected: true, current: key("valid"), candidate: key("rejected", "c3d4") }),
  provider({ current: key("rejected") }),
];

const FUNCTION_SAMPLES: Record<string, unknown[]> = {
  editLabel: ["Exemplo"], closeLabel: ["Exemplo"], removeModel: [2], saved: ["Exemplo"], keyNotSaved: ["Exemplo", "Tente de novo."], removeQuestion: ["Exemplo"], removed: ["Exemplo"],
};

function texts(): Record<string, string> {
  return Object.fromEntries(Object.entries(CUSTOM_PROVIDER_TEXTS).map(([name, value]) => {
    if (typeof value === "string") return [name, value];
    const sample = FUNCTION_SAMPLES[name];
    if (!sample) throw new Error(`Falta um exemplo para o texto "${name}" dos outros provedores.`);
    return [name, (value as (...args: unknown[]) => string)(...sample)];
  }));
}

export function customProvidersFixtures() {
  return {
    "custom-providers-empty": list([]),
    "custom-providers-not-ready": list([], false),
    "custom-providers-connected": list([CONNECTED]),
    "custom-providers-checking": list([provider({ candidate: key("checking") })]),
    "custom-provider-created": provider(),
    "custom-provider-updated": { ...CONNECTED, name: "Outro nome", models: [{ id: "glimmer", name: "Glimmer" }] },
    "custom-provider-key-saved": savedVaultEntrySchema.parse({ name: "custom-01", current: null, candidate: key("checking") }),
    ...Object.fromEntries(CUSTOM_PROVIDER_ERROR_CODES.map((code) => [`custom-provider-refusal-${code}`, { error: CUSTOM_PROVIDER_ERROR_MESSAGES[code], code }])),
    "custom-provider-rules": {
      texts: texts(),
      label: CUSTOM_PROVIDER_LABEL,
      limits: {
        providers: MAX_CUSTOM_PROVIDERS, models: MAX_CUSTOM_PROVIDER_MODELS, name: MAX_CUSTOM_PROVIDER_NAME, address: MAX_CUSTOM_PROVIDER_ADDRESS, modelId: MAX_CUSTOM_MODEL_ID, modelName: MAX_CUSTOM_MODEL_NAME,
      },
      address: ADDRESSES.map((address) => ({ args: [address], result: customProviderAddress(address) !== undefined })),
      draftProblem: cases(draftProblem, DRAFTS),
      draftInput: cases(draftInput, [[draft({ name: " Exemplo ", models: [{ id: " glimmer ", name: " Glimmer " }, { id: "", name: "" }, { id: "b", name: " " }] })]]),
      status: cases(customProviderStatus, STATUSES.map((value) => [value] as [CustomProviderDto])),
      summary: cases(customProviderSummary, [[provider()], [provider({ models: [{ id: "a", name: "A" }] })]]),
      failure: cases(customProviderFailure, [...CUSTOM_PROVIDER_ERROR_CODES, "outro", undefined].map((code) => [code] as [string | undefined])),
      settingsHref: cases((code: string | null, text: string) => modelSettingsHref("u", code ?? undefined, text), [
        [null, ""], ["model_key_missing", "Salve a chave em Configurações → Provedores."], ["model_key_missing", "Salve a chave em Configurações → Conexões."],
        ["model_key_refused", "Salve outra em Configurações → Conexões."], ["model_retired", "Escolha outro em Configurações → Agentes."],
      ]),
    },
  };
}
