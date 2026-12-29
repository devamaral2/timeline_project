import {
  type AgentsStore,
  type ComposioToolkitGuideRecord,
  TOOLKIT_GUIDE_REFRESH_LIMIT,
  ToolkitGuideRefreshLimitError,
} from "@repo/agents/store";
import { type ConnectionsGateway, sortComposioTools, VISIBLE_STATUSES } from "@repo/connections";
import type {
  ComposioConnectionDto,
  ComposioConnectionStatus,
  ComposioConnectionsDto,
  ComposioToolkitChatSupportDto,
  ComposioToolkitDetailDto,
  ComposioToolkitDto,
  ComposioToolkitGuideStateDto,
  StartComposioConnectionInput,
  StartComposioConnectionResult,
} from "@repo/contracts";
import { HttpError, NotFoundError, TooManyRequestsError } from "../../common/http-errors";
import { ComposioKeyMissingError, type PersonConnections } from "./person-connections";

const MAX_QUERY_LENGTH = 100;
const DEFAULT_LIMIT = 24;
const MAX_LIMIT = 50;
const SLUG_PATTERN = /^[a-z0-9_-]{1,100}$/;
const DEFAULT_GUIDE_FAILURE = "Não foi possível gerar o guia inicial deste serviço.";
/** O erro de modelo gravado e de quem abriu o serviço naquela vez: as outras pessoas não leem o nome do provedor dele. */
const MODEL_FAILURE = /^model_[a-z_]+: /;
const MODEL_GUIDE_FAILURE = "Este guia é escrito com o modelo de quem abre o serviço, e da última vez não havia um que desse para usar. Tente de novo.";

/**
 * Por que a pessoa não tem um modelo para escrever o guia (`model_key_missing`...); `undefined` quando tem. O guia é de todo
 * mundo e é escrito com o modelo de quem o abre (#480): quem não tem modelo não o enfileira nem o atualiza, para a falha
 * dela não ficar no guia dos outros nem gastar uma atualização da semana.
 */
export type GuideModelProblem = (userId: string) => Promise<{ code: string; message: string } | undefined>;
const HAS_MODEL: GuideModelProblem = async () => undefined;

const UNAVAILABLE_GUIDE: ComposioToolkitGuideStateDto = {
  status: "unavailable",
  content: null,
  toolCount: null,
  generatedAt: null,
  error: null,
  refreshAvailableAt: null,
};

/**
 * O estado do guia para a tela. Gerando de novo ou com a tentativa nova falha, o guia anterior vai junto: a tela o mostra
 * ate o novo ficar pronto.
 */
function guideStateFromRecord(
  record: ComposioToolkitGuideRecord,
  refreshAvailableAt: Date | null,
): ComposioToolkitGuideStateDto {
  const previous = {
    content: record.guide,
    toolCount: record.guide ? record.toolCount : null,
    generatedAt: record.guide ? record.generatedAt : null,
    refreshAvailableAt: refreshAvailableAt?.toISOString() ?? null,
  };
  if (record.status === "ready" && record.guide) {
    return { status: "ready", ...previous, error: null };
  }
  if (record.status === "failed") {
    const error = record.error && MODEL_FAILURE.test(record.error) ? MODEL_GUIDE_FAILURE : (record.error ?? DEFAULT_GUIDE_FAILURE);
    return { status: "failed", ...previous, error };
  }
  return { status: "generating", ...previous, error: null };
}

function chatSupportFor(slug: string): ComposioToolkitChatSupportDto {
  if (slug === "gmail") {
    return { status: "enabled", command: "/email", label: "Ativo no chat via /email" };
  }
  return { status: "planned", command: null, label: "Conta pronta · comando no chat em breve" };
}

/** Sem a chave do Composio da pessoa, as rotas que mudam ou buscam respondem 409 e a tela Conexões a pede. */
async function required(connections: PersonConnections, userId: string): Promise<ConnectionsGateway> {
  const gateway = await connections.forUser(userId);
  if (!gateway) throw new ComposioKeyMissingError();
  return gateway;
}

function isVisible(status: string): status is ComposioConnectionStatus {
  return (VISIBLE_STATUSES as readonly string[]).includes(status);
}

/** As contas do projeto do Composio da pessoa, com nome e logo do servico, as que funcionam primeiro e depois por nome. */
export class ListComposioConnectionsUseCase {
  constructor(private readonly connections: PersonConnections) {}

  async execute(userId: string): Promise<ComposioConnectionsDto> {
    try {
      const gateway = await this.connections.forUser(userId);
      if (!gateway) return { configured: false, connections: [] };
      return await this.list(gateway);
    } catch (error) {
      // A chave foi recusada pelo Composio no meio da leitura.
      if (error instanceof ComposioKeyMissingError) return { configured: false, connections: [] };
      throw error;
    }
  }

  private async list(gateway: ConnectionsGateway): Promise<ComposioConnectionsDto> {
    const accounts = (await gateway.listAccounts()).filter((account) => isVisible(account.status));
    const slugs = [...new Set(accounts.map((account) => account.toolkitSlug))];
    const toolkits = new Map((await gateway.toolkitsBySlug(slugs)).map((toolkit) => [toolkit.slug, toolkit]));
    const connections: ComposioConnectionDto[] = accounts.map((account) => ({
      id: account.id,
      toolkit: toolkits.get(account.toolkitSlug) ?? { slug: account.toolkitSlug, name: account.toolkitSlug, logo: null, description: null },
      status: account.status as ComposioConnectionStatus,
      alias: account.alias,
      createdAt: account.createdAt,
    }));
    connections.sort((a, b) => Number(b.status === "ACTIVE") - Number(a.status === "ACTIVE") || a.toolkit.name.localeCompare(b.toolkit.name, "pt-BR"));
    return { configured: true, connections };
  }
}

/** O catalogo do Composio filtrado pelo texto digitado. */
export class SearchComposioToolkitsUseCase {
  constructor(private readonly connections: PersonConnections) {}

  async execute(userId: string, input: { query: string; limit?: number }): Promise<ComposioToolkitDto[]> {
    const gateway = await required(this.connections, userId);
    const query = input.query.trim().slice(0, MAX_QUERY_LENGTH);
    return gateway.searchToolkits(query, Math.min(input.limit ?? DEFAULT_LIMIT, MAX_LIMIT));
  }
}

/**
 * Comeca a ligar um servico: o Connect Link dele ou, para o que nao tem login no Composio, os dados a pedir. Com
 * `credentials`, liga a conta na hora e guarda os dados no projeto do Composio da pessoa.
 */
export class StartComposioConnectionUseCase {
  constructor(private readonly connections: PersonConnections) {}

  async execute(userId: string, input: StartComposioConnectionInput): Promise<StartComposioConnectionResult> {
    const gateway = await required(this.connections, userId);
    const toolkit = input.toolkit.toLowerCase();
    if (!input.credentials) return gateway.startConnection(userId, toolkit, input.callbackUrl);
    await gateway.connectWithKey(userId, toolkit, input.credentials);
    return { kind: "connected" };
  }
}

/** Desconecta uma conta: so a que esta no projeto da chave da pessoa; a de outro projeto responde como inexistente. */
export class DeleteComposioConnectionUseCase {
  constructor(private readonly connections: PersonConnections) {}

  async execute(userId: string, connectionId: string): Promise<void> {
    const gateway = await required(this.connections, userId);
    const owned = (await gateway.listAccounts()).some((account) => account.id === connectionId);
    if (!owned) throw new NotFoundError("Conexão não encontrada");
    await gateway.deleteAccount(connectionId);
  }
}

/** Detalhes de um servico do Composio, contas do usuario, links oficiais e situacao no chat. */
export class GetComposioToolkitDetailUseCase {
  constructor(
    private readonly connections: PersonConnections,
    private readonly agents?: AgentsStore,
    private readonly modelProblem: GuideModelProblem = HAS_MODEL,
  ) {}

  async execute(userId: string, rawSlug: string): Promise<ComposioToolkitDetailDto> {
    const gateway = await required(this.connections, userId);
    const slug = rawSlug.trim().toLowerCase();
    if (!SLUG_PATTERN.test(slug)) throw new NotFoundError("Serviço não encontrado");

    // O servico sai junto com o resto, nao antes: uma ida ao Composio a menos por abertura. O slug ja vem normalizado
    // como o do Composio, e um servico que nao existe so custa uma lista de ferramentas vazia.
    const toolkitRequest = gateway.getToolkit(slug);
    const [toolkit, allAccounts, rawTools, guide] = await Promise.all([
      toolkitRequest,
      gateway.listAccounts(),
      gateway.listTools(slug),
      toolkitRequest.then((found) => (found ? this.resolveGuideState(userId, found.slug) : UNAVAILABLE_GUIDE)),
    ]);
    if (!toolkit) throw new NotFoundError("Serviço não encontrado");

    const summary: ComposioToolkitDto = {
      slug: toolkit.slug,
      name: toolkit.name,
      logo: toolkit.logo,
      description: toolkit.description,
    };

    const accounts: ComposioConnectionDto[] = allAccounts
      .filter((account) => isVisible(account.status) && account.toolkitSlug.toLowerCase() === toolkit.slug.toLowerCase())
      .map((account) => ({
        id: account.id,
        toolkit: summary,
        status: account.status as ComposioConnectionStatus,
        alias: account.alias,
        createdAt: account.createdAt,
      }))
      .sort((a, b) => Number(b.status === "ACTIVE") - Number(a.status === "ACTIVE") || b.createdAt.localeCompare(a.createdAt));

    return {
      slug: toolkit.slug,
      name: toolkit.name,
      logo: toolkit.logo,
      description: toolkit.description,
      categories: toolkit.categories,
      authSchemes: toolkit.authSchemes,
      toolsCount: toolkit.toolsCount,
      docs: toolkit.docs,
      keyForm: toolkit.keyForm,
      accounts,
      chatSupport: chatSupportFor(toolkit.slug),
      tools: sortComposioTools(rawTools),
      guide,
    };
  }

  private async resolveGuideState(userId: string, toolkitSlug: string): Promise<ComposioToolkitGuideStateDto> {
    if (!this.agents) return UNAVAILABLE_GUIDE;

    const existing = await this.agents.toolkitGuides.get(toolkitSlug);
    const refreshAvailableAt = await this.agents.toolkitGuides.refreshAvailableAt(toolkitSlug);
    if (existing) {
      if (existing.status === "generating") {
        const run = existing.runId ? await this.agents.runs.get(existing.runId) : undefined;
        const stillActive = run !== undefined && (run.status === "queued" || run.status === "running");
        if (!stillActive) {
          const error =
            run?.error ??
            (run?.status === "cancelled"
              ? "Geração do guia cancelada."
              : DEFAULT_GUIDE_FAILURE);
          const reconciled = await this.agents.toolkitGuides.markFailedIfGenerating(toolkitSlug, {
            error,
            runId: existing.runId,
          });
          if (!reconciled) {
            const latest = await this.agents.toolkitGuides.get(toolkitSlug);
            if (latest) return guideStateFromRecord(latest, refreshAvailableAt);
          }
          return guideStateFromRecord({ ...existing, status: "failed", error }, refreshAvailableAt);
        }
      }
      return guideStateFromRecord(existing, refreshAvailableAt);
    }

    const problem = await this.modelProblem(userId);
    if (problem) return { ...UNAVAILABLE_GUIDE, status: "failed", error: problem.message };

    const { guide } = await this.agents.enqueueToolkitGuide({
      userId,
      toolkitSlug,
      mode: "first-visit",
    });
    return guideStateFromRecord(guide, refreshAvailableAt);
  }
}

/** Forca a regeneracao idempotente do guia inicial de um servico do Composio, ate 3 por servico em 7 dias (429 depois). */
export class RefreshComposioToolkitGuideUseCase {
  constructor(
    private readonly connections: PersonConnections,
    private readonly agents?: AgentsStore,
    private readonly modelProblem: GuideModelProblem = HAS_MODEL,
  ) {}

  async execute(userId: string, rawSlug: string): Promise<ComposioToolkitGuideStateDto> {
    const gateway = await required(this.connections, userId);
    const slug = rawSlug.trim().toLowerCase();
    if (!SLUG_PATTERN.test(slug)) throw new NotFoundError("Serviço não encontrado");

    const toolkit = await gateway.getToolkit(slug);
    if (!toolkit) throw new NotFoundError("Serviço não encontrado");

    if (!this.agents) return UNAVAILABLE_GUIDE;

    const problem = await this.modelProblem(userId);
    if (problem) throw new HttpError(400, problem.message, { code: problem.code });

    try {
      const { guide } = await this.agents.enqueueToolkitGuide({
        userId,
        toolkitSlug: toolkit.slug,
        mode: "refresh",
      });
      return guideStateFromRecord(guide, await this.agents.toolkitGuides.refreshAvailableAt(toolkit.slug));
    } catch (error) {
      if (!(error instanceof ToolkitGuideRefreshLimitError)) throw error;
      throw new TooManyRequestsError(
        `O guia deste serviço já foi atualizado ${TOOLKIT_GUIDE_REFRESH_LIMIT} vezes nesta semana.`,
        { refreshAvailableAt: error.availableAt.toISOString() },
      );
    }
  }
}
