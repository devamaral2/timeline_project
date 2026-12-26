import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FreeUsageSettings, ReserveUsage } from "@repo/agents/catalog";
import { AgentsStore, openAgentsDatabase, openUpToDateAgentsDatabase } from "@repo/agents/store";
import type { ProjectDto } from "@repo/contracts";
import { AgentFileNotFoundError, type AgentFilesService } from "@repo/agent-files";
import type { ArtifactRepository, TaskRepository } from "@repo/domain";
import { type FreeOfferReader, reserveUsageFromOffer } from "../free-offer";
import { AgentsStoreRuntimeClient } from "../../../infrastructure/agents/agents-store.runtime-client";
import { AgentsStoreRequestSource, RequestReadModel, type RequestAppData } from "../compat";
import { StartStandaloneRequests } from "../start-standalone-requests";
import { fakeModelSources } from "./chat-creation-kit";

export const PERSONAL: ProjectDto = { id: "project-personal", name: "diario", personal: true, glyph: "wave", glyphChosen: false, hue: null };
export const WORK: ProjectDto = { id: "01ARZ3NDEKTSV4RRFFQ69G5FAV", name: "timeline_project", personal: false, glyph: "sun", glyphChosen: false, hue: 227 };

const app: RequestAppData = {
  project: async (_user, projectId) => (projectId === WORK.id ? WORK : PERSONAL),
  createdByRun: async () => ({ tasks: [], artifacts: [] }),
  describe: async () => new Map(),
  machine: async () => undefined,
};

export interface FakeArtifact {
  id: string;
  userId: string;
  type: string;
  data: unknown;
}

export interface FakeTask {
  id: string;
  userId: string;
  projectId: string | null;
}

/** Os arquivos de skill e agente que o servico falso conhece. */
export const KNOWN_FILE = "hermes/skills/agenda/SKILL.md";

/**
 * A criacao das execucoes avulsas dos pedidos (`edit`, `voice`, `edit-request`) sobre um `agents.db` de verdade (o que a API
 * usa) e um `app.db` falso (so o que a criacao consulta: tarefas, artefatos e arquivos). `worker()` abre outra conexao, como o
 * processo do worker.
 */
export class StandaloneCreationKit {
  readonly dir = mkdtempSync(join(tmpdir(), "api-standalone-creation-"));
  readonly path = join(this.dir, "agents.sqlite");
  readonly store: AgentsStore;
  readonly runtime: AgentsStoreRuntimeClient;
  readonly readModel: RequestReadModel;
  readonly starts: StartStandaloneRequests;
  /** O registro de uso de cada pedido: por padrao, sem uso gratis e sem chave de ninguem. */
  readonly reserve: ReserveUsage;
  /** A oferta do uso gratis que o worker gravaria no `agents.db` (ADR 0071). */
  free: FreeUsageSettings | undefined;
  readonly offer: FreeOfferReader = async () => this.free;
  readonly tasks = new Map<string, FakeTask>();
  readonly artifacts = new Map<string, FakeArtifact>();
  readonly files = new Set<string>([KNOWN_FILE]);
  private readonly opened: AgentsStore[] = [];

  constructor(options: { free?: FreeUsageSettings } = {}) {
    this.free = options.free;
    this.reserve = reserveUsageFromOffer(fakeModelSources(), this.offer);
    openAgentsDatabase(this.path).close();
    this.store = this.worker();
    this.runtime = new AgentsStoreRuntimeClient(this.store);
    this.readModel = new RequestReadModel(new AgentsStoreRequestSource(this.store), app);
    this.starts = new StartStandaloneRequests(
      this.runtime,
      {
        tasks: { findById: async (id: string) => this.tasks.get(id) } as unknown as Pick<TaskRepository, "findById">,
        artifacts: { findById: async (id: string) => this.artifacts.get(id) } as unknown as Pick<ArtifactRepository, "findById">,
      },
      {
        read: (path: string) => {
          if (!this.files.has(path)) throw new AgentFileNotFoundError(path);
          return { path, text: "# agenda" };
        },
      } as unknown as Pick<AgentFilesService, "read">,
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
