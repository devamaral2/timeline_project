import { createHash } from "node:crypto";
import type { ExternalWriteCardDto } from "@repo/contracts";
import type { ExternalWriteRequest, ExternalWriteRequestStore } from "@repo/domain";
import { SECRET_PLACEHOLDER } from "@repo/runtime";
import { maskSecrets, sanitizeForRecord } from "@repo/sanitizer";
import type { ClassifiedCall, ServiceCatalog } from "./catalog";
import { ExternalWriteHeldError } from "./gate";

/**
 * A escrita que pergunta vira um pedido (spec #569, ADR 0095): os parametros exatos, o cartao montado aqui e o resumo que o
 * worker confere antes de executar. O agente so sabe que o pedido foi feito: numa conversa o turno acaba; sem conversa
 * (a tarefa agendada) a execucao segue com o que nao depende dele.
 */

/** O prazo de um pedido. */
export const REQUEST_TTL_MS = 7 * 24 * 60 * 60_000;

/** A chave de `details` do resultado que abre um pedido: e por ela que a conferencia de conteudo o reconhece como do produto. */
export const WRITE_REQUEST_DETAIL = "externalWriteRequest";

export interface HeldWrite {
  toolCallId: string;
  service: string;
  tool: string;
  args: Readonly<Record<string, unknown>>;
  call: ClassifiedCall;
  catalog: ServiceCatalog | undefined;
}

/** O que a ferramenta devolve ao modelo no lugar da escrita. `terminate` so na conversa, que para e espera a pessoa. */
export interface WriteRequested {
  content: { type: "text"; text: string }[];
  details: { [WRITE_REQUEST_DETAIL]: string };
  terminate: boolean;
}

export type AskForApproval = (held: HeldWrite) => Promise<WriteRequested>;

/**
 * Se o resultado de uma ferramenta `mcp` e um pedido aberto, texto do produto. So serve para ela: ali os `details` sao sempre
 * do worker, nunca do servidor.
 */
export function isWriteRequest(result: unknown): boolean {
  return typeof (result as { details?: Record<string, unknown> } | undefined)?.details?.[WRITE_REQUEST_DETAIL] === "string";
}

/** O resumo criptografico do que vai ser mandado, por quem, e do estado que a pessoa viu, quando ha. */
export function requestDigest({ userId, service, tool, args, pinned }: { userId: string; service: string; tool: string; args: string; pinned?: string | undefined }): string {
  return createHash("sha256").update(JSON.stringify([userId, service, tool, args, ...(pinned === undefined ? [] : [pinned])])).digest("hex");
}

/**
 * Se a mascara de segredos mudaria algum parametro. A mascara da execucao roda por fora da ferramenta, entao a chave da pessoa
 * ja chega aqui trocada pela marca dela: a marca tambem recusa.
 */
function carriesSecret(args: Readonly<Record<string, unknown>>): boolean {
  const text = JSON.stringify(args);
  return text.includes(SECRET_PLACEHOLDER) || maskSecrets(text) !== text || JSON.stringify(sanitizeForRecord(args)) !== text;
}

const shown = (value: unknown): string => {
  if (typeof value === "boolean") return value ? "sim" : "não";
  if (typeof value === "string") return value === "" ? "(vazio)" : value;
  return JSON.stringify(value, null, 2);
};

const isFile = (file: unknown): file is { path: string; content: string } =>
  typeof file === "object" && file !== null && Object.keys(file).every((key) => key === "path" || key === "content") &&
  typeof (file as { path?: unknown }).path === "string" && typeof (file as { content?: unknown }).content === "string";

/**
 * O cartao: a acao por extenso e **todo** parametro, inteiro, mais o que o estado preso acrescenta. So `owner` e `repo` saem,
 * quando a acao ja diz o repositorio.
 */
export function buildCard({ call, args, catalog, more = [] }: Pick<HeldWrite, "call" | "args" | "catalog"> & { more?: ExternalWriteCardDto["fields"] }): ExternalWriteCardDto {
  const said = typeof args.owner === "string" && typeof args.repo === "string" && `${args.owner}/${args.repo}`.toLowerCase() === call.destination?.target;
  const fields = Object.entries(args)
    .filter(([name]) => !(said && (name === "owner" || name === "repo")))
    .flatMap(([name, value]) => {
      if (name === "files" && Array.isArray(value) && value.every(isFile)) {
        return value.map((file) => ({ label: `Arquivo ${file.path}`, value: shown(file.content) }));
      }
      return [{ label: catalog?.fieldLabel?.(name) ?? name, value: shown(value) }];
    });
  return { action: call.summary, fields: [...fields, ...more] };
}

const REQUESTED = (action: string) =>
  `Ainda não executei. ${action}: virou um pedido para a pessoa aprovar no cartão desta conversa. Nada foi enviado ao serviço. Não tente o mesmo por outra ferramenta ou caminho, e não diga que foi feito.`;

const IN_FLIGHT = (action: string) =>
  `Não criei outro pedido. ${action}: um pedido igual já foi aprovado pela pessoa e está sendo executado. Não repita a ação nem tente por outro caminho: diga à pessoa que o resultado aparece no cartão.`;

const AWAITING = (action: string) =>
  `Ainda não executei. ${action}: é um pedido que aguarda a pessoa aprovar num cartão do app. Nada foi enviado ao serviço. Não tente o mesmo por outra ferramenta ou caminho, e não diga que foi feito: siga com o que não depende disso e diga no fim que esta ação está esperando a pessoa.`;

/** O pedido igual que ja existia, sem conversa: o que o agente le depende de onde ele esta. Nada do que o servico respondeu entra. */
const ALREADY_REQUESTED: Record<ExternalWriteRequest["status"], (action: string) => string> = {
  pending: AWAITING,
  approved: (action) => `${action}: a pessoa já aprovou este pedido, e o app o executa sem você. Não peça nem tente de novo, e não diga que terminou.`,
  executing: (action) => `${action}: a pessoa já aprovou este pedido, e o app o está executando. Não peça nem tente de novo, e não diga que terminou.`,
  done: (action) => `${action}: já foi executado depois do sim da pessoa. Não repita.`,
  rejected: (action) => `${action}: a pessoa recusou este pedido, e nada foi enviado. Não tente de novo nem por outro caminho.`,
  failed: (action) => `${action}: a pessoa aprovou e a ação falhou. Não tente de novo nesta execução e diga no fim que ela falhou.`,
  unknown: (action) => `${action}: a pessoa aprovou e não se sabe se valeu. Não repita: diga no fim que ela precisa conferir no serviço.`,
  expired: (action) => `${action}: o pedido venceu sem resposta, e nada foi enviado. Diga no fim que ficou por fazer.`,
};

/** A frase com que o turno acaba quando ha pedidos esperando: montada aqui, e e o que a pessoa le como fala do agente. */
export function approvalSentence(requests: readonly ExternalWriteRequest[]): string | undefined {
  if (requests.length === 0) return undefined;
  const actions = requests.map((request) => `- ${request.card.action}`).join("\n");
  return `Preciso do seu sim para continuar:\n${actions}\n\nAprove ou recuse no cartão. Nada foi enviado ao serviço, e responder por texto não aprova.`;
}

export interface WriteApprovalOptions {
  requests: Pick<ExternalWriteRequestStore, "create" | "list">;
  /** Sem `conversationId` o pedido nao encerra a execucao, e nada continua depois da decisao. */
  run: { id: string; userId: string; threadId: string; conversationId: string | null | undefined };
  /** Chamado antes de um pedido novo ser gravado. */
  onRequest?(): Promise<unknown>;
  /** A classe do que a execucao leu ate agora (ADR 0082). */
  origin(): Promise<"model" | "tool">;
  /** So na conversa: o pendente igual de outra execucao passou a ser desta, e aquela pode nao ter mais o que esperar. */
  moved?(fromRunId: string): Promise<void>;
  clock?: () => Date;
}

export function createWriteApproval({ requests, run, onRequest, origin, moved, clock = () => new Date() }: WriteApprovalOptions): AskForApproval {
  const answered = (id: string, text: string, terminate: boolean): WriteRequested => ({
    content: [{ type: "text", text }],
    details: { [WRITE_REQUEST_DETAIL]: id },
    terminate,
  });

  return async ({ toolCallId, service, tool, args, call, catalog }) => {
    // A acao que depende de um estado que muda guarda o estado que a pessoa vai ver (o commit do pull request, no merge).
    const state = catalog?.pin ? await catalog.pin(tool, args) : { args };
    if ("reason" in state) throw new ExternalWriteHeldError(call.summary, state.reason);
    if (carriesSecret(state.args)) {
      throw new ExternalWriteHeldError(call.summary, "os parâmetros têm algo com formato de segredo, e um pedido nunca guarda segredo");
    }
    const text = JSON.stringify(state.args);
    const pinned = state.pinned && JSON.stringify(state.pinned);
    const digest = requestDigest({ userId: run.userId, service, tool, args: text, pinned });
    // Sem conversa, a tentativa do job retoma a mesma execucao: a mesma chamada nao vira um segundo pedido.
    const known = run.conversationId ? undefined : (await requests.list(run.userId, { runId: run.id })).find((request) => request.digest === digest);
    if (known) return answered(known.id, ALREADY_REQUESTED[known.status](call.summary), false);
    await onRequest?.();
    const createdAt = clock();
    const request = await requests.create({
      userId: run.userId,
      runId: run.id,
      threadId: run.threadId,
      toolCallId,
      service,
      tool,
      operation: call.operation,
      destination: call.destination,
      allowable: call.allowable,
      args: text,
      pinned,
      digest,
      card: buildCard({ call, args: state.args, catalog, more: state.fields }),
      origin: await origin(),
      createdAt,
      expiresAt: new Date(createdAt.getTime() + REQUEST_TTL_MS),
    }, { withinRun: !run.conversationId });
    if (request.movedFrom) await moved?.(request.movedFrom);
    if (!run.conversationId) return answered(request.id, ALREADY_REQUESTED[request.status](call.summary), false);
    // O pedido de outra execucao que voltou ja foi aprovado: nao ha o que esperar, e o agente segue para responder.
    const mine = request.runId === run.id;
    return answered(request.id, (mine ? REQUESTED : IN_FLIGHT)(call.summary), mine);
  };
}
