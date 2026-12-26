import type { ModelSelection } from "@repo/contracts";
import { defaultModelSchema, modelSelectionSchema, providersSchema, savedVaultEntrySchema, saveVaultKeyInputSchema, vaultSchema } from "@repo/contracts/schemas";
import type { DefaultModelDto, ProviderDto, ProvidersDto } from "@repo/contracts/providers";
import { VAULT_KEY_NAMES, type VaultKeyDto } from "@repo/contracts/vault";
import type { FakeArea, FakeStore } from ".";

/** Área dos provedores (`/api/ai/providers`, `/api/ai/default-model`) e das chaves deles e das ferramentas (`/api/ai/vault`). */

const STATE = "providers";
const SAVED_AT = "2026-12-21T12:00:00.000Z";

type State = ProvidersDto & { id: string; chosen: DefaultModelDto; tools: ProviderDto[] };

export interface ProvidersSeed {
  providers?: ProviderDto[];
  /** A chave salva de uma ferramenta dos agentes ("exa"); as demais vêm sem chave. */
  tools?: Readonly<Record<string, VaultKeyDto>>;
  ready?: boolean;
  published?: boolean;
  default?: DefaultModelDto;
}

export function providerKeyFixture(patch: Partial<VaultKeyDto> = {}): VaultKeyDto {
  return { lastFour: "4f2a", status: "valid", checkFailed: false, savedAt: SAVED_AT, checkedAt: SAVED_AT, ...patch };
}

export function providerFixture(id: string, name: string, patch: Partial<ProviderDto> = {}): ProviderDto {
  return {
    id, name, defaultModel: `${id}-1`, models: [{ id: `${id}-1`, name: `${name} 1`, efforts: ["low", "medium", "high"] }],
    connected: false, current: null, candidate: null, ...patch,
  };
}

function seeded(store: FakeStore, seed: ProvidersSeed): State {
  const table = store.table<State>(STATE);
  let state = table.get(STATE);
  if (!state) {
    state = {
      id: STATE, ready: seed.ready ?? true, published: seed.published ?? true,
      providers: structuredClone(seed.providers ?? []), chosen: seed.default ?? { default: null, status: "unset" },
      tools: ["composio", "exa", "firecrawl", "github", "ai-memory"]
        .map((id) => providerFixture(id, id, { models: [], current: seed.tools?.[id] ?? null })),
    };
    table.set(STATE, state);
  }
  return state;
}

function found(state: State, id: string): ProviderDto {
  const provider = [...state.providers, ...state.tools].find((entry) => entry.id === id);
  if (!provider) throw new Error(`provedor desconhecido: ${id}`);
  return provider;
}

/** O worker respondeu à chave que esperava conferência, ou desistiu (`no_answer`). */
export function settleKey(store: FakeStore, id: string, outcome: "valid" | "rejected" | "no_answer"): void {
  const state = store.table<State>(STATE).get(STATE);
  if (!state) throw new Error("nada lido ainda");
  const provider = found(state, id);
  const candidate = provider.candidate;
  if (!candidate) throw new Error(`sem chave esperando em ${id}`);
  if (outcome === "no_answer") provider.candidate = { ...candidate, checkFailed: true };
  else if (outcome === "rejected") provider.candidate = { ...candidate, status: "rejected", checkedAt: SAVED_AT };
  else {
    provider.current = { ...candidate, status: "valid", checkedAt: SAVED_AT };
    provider.candidate = null;
    provider.connected = true;
    if (provider.models.length === 0) return;
    // A primeira chave aceita vira o padrão da pessoa, como no servidor.
    state.chosen = state.chosen.default ? { ...state.chosen, status: "ready" }
      : { default: { provider: id, model: provider.defaultModel, effort: "medium" }, status: "ready" };
  }
}

export function providersArea(seed: ProvidersSeed = {}): FakeArea {
  return {
    name: "provedores",
    routes: [
      {
        method: "GET", path: "/api/ai/providers", output: providersSchema,
        handle: (_request, store) => {
          const { id: _id, chosen: _chosen, tools: _tools, ...body } = seeded(store, seed);
          return { status: 200, body: structuredClone(body) };
        },
      },
      {
        method: "GET", path: "/api/ai/vault", output: vaultSchema,
        handle: (_request, store) => {
          const state = seeded(store, seed);
          const keys = VAULT_KEY_NAMES.map((name) => {
            const saved = [...state.providers, ...state.tools].find((entry) => entry.id === name);
            return { name, current: saved?.current ?? null, candidate: saved?.candidate ?? null };
          });
          return { status: 200, body: structuredClone({ ready: state.ready, keys }) };
        },
      },
      {
        method: "PUT", path: "/api/ai/vault/:name", input: saveVaultKeyInputSchema, output: savedVaultEntrySchema,
        handle: ({ params, body }, store) => {
          const provider = found(seeded(store, seed), params.name!);
          const { value } = body as { value: string };
          provider.candidate = providerKeyFixture({ lastFour: value.slice(-4), status: "checking", checkedAt: null });
          return { status: 200, body: { name: provider.id, current: provider.current, candidate: provider.candidate } };
        },
      },
      {
        method: "DELETE", path: "/api/ai/vault/:name",
        handle: ({ params }, store) => {
          const state = seeded(store, seed);
          const provider = found(state, params.name!);
          Object.assign(provider, { current: null, candidate: null, connected: false });
          if (state.chosen.default?.provider === provider.id) state.chosen = { ...state.chosen, status: "missing_key" };
          return { status: 204 };
        },
      },
      { method: "GET", path: "/api/ai/default-model", output: defaultModelSchema, handle: (_request, store) => ({ status: 200, body: seeded(store, seed).chosen }) },
      {
        method: "PUT", path: "/api/ai/default-model", input: modelSelectionSchema, output: defaultModelSchema,
        handle: ({ body }, store) => {
          const state = seeded(store, seed);
          state.chosen = { default: body as ModelSelection, status: "ready" };
          return { status: 200, body: state.chosen };
        },
      },
    ],
  };
}
