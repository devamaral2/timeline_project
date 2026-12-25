import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type FreeUsageSettings, type ModelChoice, type ModelStateSources, type ReserveUsage } from "@repo/agents/catalog";
import { AgentsStore, openAgentsDatabase, openUpToDateAgentsDatabase } from "@repo/agents/store";
import type { ProjectDto } from "@repo/contracts";
import { type FreeOfferReader, reserveUsageFromOffer } from "../free-offer";
import { AgentsStoreRuntimeClient } from "../../../infrastructure/agents/agents-store.runtime-client";
import { AgentsStoreRequestSource, RequestReadModel, type RequestAppData } from "../compat";
import { RequestTargets } from "../request-targets";
import { StartChatRequests } from "../start-chat-requests";

/** Os projetos que o `app.db` falso conhece: o pessoal e um que o usuario tem. */
export const PERSONAL: ProjectDto = { id: "project-personal", name: "diario", personal: true, glyph: "wave", glyphChosen: false, hue: null };
export const WORK: ProjectDto = { id: "01ARZ3NDEKTSV4RRFFQ69G5FAV", name: "timeline_project", personal: false, glyph: "sun", glyphChosen: false, hue: 227 };

/**
 * O estado dos modelos de cada pessoa, em memoria: o catalogo de um provedor (`groq`), e quem esta em `withKey` tem a chave
 * dele aceita (e o padrao que a primeira chave vira).
 */
export function fakeModelSources(withKey: readonly string[] = []): ModelStateSources {
  const defaults = new Map<string, ModelChoice>();
  return {
    catalog: async () => [{ id: "groq", name: "Groq", models: [{ id: "gpt-oss", efforts: [] }] }],
    keys: async (userId) => (withKey.includes(userId) ? [{ name: "groq", slot: "current", status: "valid", savedAt: new Date(0), checkedAt: new Date(0) }] : []),
    preferences: {
      get: async (userId) => defaults.get(userId),
      setIfAbsent: async (userId, choice) => {
        if (!defaults.has(userId)) defaults.set(userId, choice);
        return defaults.get(userId) as ModelChoice;
      },
    },
  };
}

const app: RequestAppData = {
  project: async (_user, projectId) => (projectId === WORK.id ? WORK : PERSONAL),
  createdByRun: async () => ({ tasks: [], artifacts: [] }),
  describe: async () => new Map(),
  machine: async () => undefined,
};

/**
 * A criacao do chat sobre um `agents.db` de verdade (o que a API usa) e o `app.db` falso (so os projetos que o usuario tem).
 * `worker()` abre outra conexao, como o processo do worker.
 */
export class ChatCreationKit {
  readonly dir = mkdtempSync(join(tmpdir(), "api-chat-creation-"));
  readonly path = join(this.dir, "agents.sqlite");
  readonly store: AgentsStore;
  readonly runtime: AgentsStoreRuntimeClient;
  readonly source: AgentsStoreRequestSource;
  readonly targets: RequestTargets;
  readonly readModel: RequestReadModel;
  readonly starts: StartChatRequests;
  /** O registro de uso de cada pedido: por padrao, sem uso gratis e sem chave de ninguem. */
  readonly reserve: ReserveUsage;
  /** A oferta do uso gratis que o worker gravaria no `agents.db` (ADR 0071); trocar `free` vale no pedido seguinte. */
  free: FreeUsageSettings | undefined;
  readonly offer: FreeOfferReader = async () => this.free;
  /** As chaves e os padroes das pessoas, de onde a decisao do modelo le. */
  readonly sources: ModelStateSources;
  private readonly opened: AgentsStore[] = [];

  constructor(options: { ownedProjects?: string[]; free?: FreeUsageSettings; withKey?: readonly string[] } = {}) {
    openAgentsDatabase(this.path).close();
    this.store = this.worker();
    this.runtime = new AgentsStoreRuntimeClient(this.store);
    this.source = new AgentsStoreRequestSource(this.store);
    this.targets = new RequestTargets(this.source);
    this.readModel = new RequestReadModel(this.source, app);
    const owned = new Set(options.ownedProjects ?? [WORK.id]);
    this.sources = fakeModelSources(options.withKey);
    this.free = options.free;
    this.reserve = reserveUsageFromOffer(this.sources, this.offer);
    this.starts = new StartChatRequests(
      this.runtime,
      this.targets,
      { find: async (_user: string, id: string) => (owned.has(id) ? ({ id } as never) : undefined) },
      async (userId, id) => {
        const found = await this.readModel.get(userId, id);
        if (!found.found) throw new Error(`request ${id} not found`);
        return found.request;
      },
      this.reserve,
    );
  }

  worker(): AgentsStore {
    const store = new AgentsStore(openUpToDateAgentsDatabase(this.path));
    this.opened.push(store);
    return store;
  }

  close(): void {
    for (const store of this.opened.splice(0)) store.database.close();
    rmSync(this.dir, { recursive: true, force: true });
  }
}

/** Quem pede, nas rotas de criacao: o auth de mentira dos testes assina o cracha do pedido (`testing/auth-badges`). */
export { as as asUser, asAdmin } from "../../../testing/auth-badges";
