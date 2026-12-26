import { createHash, randomUUID } from "node:crypto";
import {
  type AgentChangesResult,
  type AgentWorkspace,
  type ArtifactModel,
  agentToolArguments as args,
  RuleError,
} from "@repo/domain";
import { BadRequestError } from "../../common/http-errors";
import { refuseSensitiveData } from "../../api-core/requests/sensitive-data";
import { type AuthenticatedUser, writerOrigin } from "../../http/request-identity/authenticated-user";

const KEYS = ["tasks", "notes", "taskEdits", "artifactEdits", "series", "seriesEdits", "projectId"];

/** Quem pede e como a chamada se identifica: a execucao do agente que escreve e a chave que protege a repeticao. */
export interface ApplyAgentChangesContext {
  /** O `Idempotency-Key` da requisicao: a chamada de ferramenta. Cada coisa criada leva uma chave derivada dela e da posicao. */
  idempotencyKey?: string;
  /** A execucao do `agents.db` que escreve (`created_by_run_id`); ausente quando e o dono pelo MCP. */
  runId?: string;
  /** A IA que escreve, para marcar as notas que ela cria. */
  writer?: ArtifactModel;
}

/** O que a rota devolve: o resultado do dominio e a frase pronta que o agente repete. */
export type ApplyAgentChangesResponse = AgentChangesResult & { message: string };

/**
 * `POST /api/agent/changes`: o `apply_changes` do agente (ADR 0020, 0053) pelo HTTP. As mesmas regras do `domain-capability` do
 * worker: o corpo e lido pelos mesmos leitores de argumentos (`agentToolArguments`), o lote vai inteiro ou nao vai e nao ha
 * remocao. A chave de cada coisa criada nasce da `Idempotency-Key` e da posicao dela no lote: repetir a chamada (a retomada de uma
 * execucao que caiu) nao grava nada e devolve o que ja existia.
 */
export class ApplyAgentChangesUseCase {
  constructor(private readonly workspace: Pick<AgentWorkspace, "applyChanges">) {}

  async execute(body: unknown, actor: AuthenticatedUser, context: ApplyAgentChangesContext = {}): Promise<ApplyAgentChangesResponse> {
    const parsed = parse(body);
    // A refeicao cria o alimento pendente, que vira o pedido de calcular os nutrientes: o nome, a descricao e o que foi comido vao a um modelo.
    for (const task of parsed.tasks) if (task.kind === "meal") refuseSensitiveData(...[task.name, task.foodName, task.foods, task.description].filter((text): text is string => text !== undefined));
    const salt = context.idempotencyKey ?? randomUUID();
    try {
      const result = await this.workspace.applyChanges({
        userId: actor.userId,
        origin: writerOrigin(actor),
        runId: context.runId,
        writeKey: (slot) => createHash("sha256").update(`${salt}:${slot}`).digest("hex"),
        model: context.writer,
        ...parsed,
      });
      return { ...result, message: describeChanges(result) };
    } catch (error) {
      // Uma regra do dominio que o lote quebrou (um `Error` simples ou a `RuleError` das series) e do modelo corrigir.
      if (error instanceof RuleError || error?.constructor === Error) throw new BadRequestError((error as Error).message);
      throw error;
    }
  }
}

function parse(body: unknown) {
  try {
    const params = args.asObject(body, "apply_changes");
    args.onlyKeys(params, KEYS, "apply_changes");
    const tasks = args.objectList(params, "tasks").map((item, index) => args.parseNewTask(item, `tasks[${index}]`));
    const notes = args.objectList(params, "notes").map((item, index) => args.parseNote(item, `notes[${index}]`));
    const taskEdits = args.objectList(params, "taskEdits").map((item, index) => args.parseTaskEdit(item, `taskEdits[${index}]`));
    const artifactEdits = args.objectList(params, "artifactEdits").map((item, index) => args.parseArtifactEdit(item, `artifactEdits[${index}]`));
    const series = args.objectList(params, "series").map((item, index) => args.parseNewSeries(item, `series[${index}]`));
    const seriesEdits = args.objectList(params, "seriesEdits").map((item, index) => args.parseSeriesEdit(item, `seriesEdits[${index}]`));
    if (tasks.length + notes.length + taskEdits.length + artifactEdits.length + series.length + seriesEdits.length === 0) {
      throw new Error("apply_changes: nothing to change, give at least one task, note, series or edit");
    }
    return { projectId: args.optionalText(params, "projectId", 128), tasks, notes, taskEdits, artifactEdits, series, seriesEdits };
  } catch (error) {
    throw new BadRequestError(error instanceof Error ? error.message : "Invalid changes");
  }
}

/** A frase que o agente le: o que foi criado e alterado, com os ids para o passo seguinte. */
export function describeChanges(result: AgentChangesResult): string {
  const lines = result.touched.map((entity) => {
    const linked = entity.linkedTo.map((other) => `${other.kind} ${other.id}`).join(", ");
    return `${entity.operation === "create" ? "created" : "updated"} ${entity.kind} ${entity.id} | ${entity.name}${linked ? ` (linked to ${linked})` : ""}`;
  });
  // A serie nao e uma linha: a ocorrencia dela e. Os ids das series e dos projetos novos vao junto, para o passo seguinte.
  for (const id of result.seriesIds) lines.push(`created series ${id} (its first occurrence is listed above)`);
  for (const id of result.seriesEditedIds) lines.push(`updated series ${id}`);
  for (const project of result.createdProjects) lines.push(`created project ${project.id} | ${project.name}`);
  const head = result.replayed ? "These changes were already saved" : "Changes saved";
  return lines.length ? `${head}:\n${lines.join("\n")}` : `${head}: nothing needed to change.`;
}
