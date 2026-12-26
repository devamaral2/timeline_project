import { createHash } from "node:crypto";
import type { ExternalWriteCardDto } from "@repo/contracts";
import type { ExternalWriteRequest, ExternalWriteRequestStore } from "@repo/domain";
import { SECRET_PLACEHOLDER } from "@repo/runtime";
import { maskSecrets, sanitizeForRecord } from "@repo/sanitizer";
import type { ClassifiedCall, ServiceCatalog } from "./catalog";
import { ExternalWriteHeldError } from "./gate";

/**
 * A escrita que pergunta vira um pedido (spec #569, ADR 0095): os parametros exatos, o cartao montado aqui e o resumo que o
 * worker confere antes de executar. O agente so sabe que o pedido foi feito e o turno acaba.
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

/** O que a ferramenta devolve ao modelo no lugar da escrita: o pedido foi feito, e o turno acaba. */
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

/** O resumo criptografico do que vai ser mandado, por quem. */
export function requestDigest({ userId, service, tool, args }: { userId: string; service: string; tool: string; args: string }): string {
  return createHash("sha256").update(JSON.stringify([userId, service, tool, args])).digest("hex");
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

/** O cartao: a acao por extenso e **todo** parametro, inteiro. So `owner` e `repo` saem, quando a acao ja diz o repositorio. */
export function buildCard({ call, args, catalog }: Pick<HeldWrite, "call" | "args" | "catalog">): ExternalWriteCardDto {
  const said = typeof args.owner === "string" && typeof args.repo === "string" && `${args.owner}/${args.repo}`.toLowerCase() === call.destination?.target;
  const fields = Object.entries(args)
    .filter(([name]) => !(said && (name === "owner" || name === "repo")))
    .flatMap(([name, value]) => {
      if (name === "files" && Array.isArray(value) && value.every(isFile)) {
        return value.map((file) => ({ label: `Arquivo ${file.path}`, value: shown(file.content) }));
      }
      return [{ label: catalog?.fieldLabel?.(name) ?? name, value: shown(value) }];
    });
  return { action: call.summary, fields };
}

const REQUESTED = (action: string) =>
  `Ainda não executei. ${action}: virou um pedido para a pessoa aprovar no cartão desta conversa. Nada foi enviado ao serviço. Não tente o mesmo por outra ferramenta ou caminho, e não diga que foi feito.`;

const IN_FLIGHT = (action: string) =>
  `Não criei outro pedido. ${action}: um pedido igual já foi aprovado pela pessoa e está sendo executado. Não repita a ação nem tente por outro caminho: diga à pessoa que o resultado aparece no cartão.`;

/** A frase com que o turno acaba quando ha pedidos esperando: montada aqui, e e o que a pessoa le como fala do agente. */
export function approvalSentence(requests: readonly ExternalWriteRequest[]): string | undefined {
  if (requests.length === 0) return undefined;
  const actions = requests.map((request) => `- ${request.card.action}`).join("\n");
  return `Preciso do seu sim para continuar:\n${actions}\n\nAprove ou recuse no cartão. Nada foi enviado ao serviço, e responder por texto não aprova.`;
}

export interface WriteApprovalOptions {
  requests: Pick<ExternalWriteRequestStore, "create">;
  run: { id: string; userId: string; threadId: string };
  /** A classe do que a execucao leu ate agora (ADR 0082). */
  origin(): Promise<"model" | "tool">;
  /** O pendente igual de outra execucao passou a ser desta: aquela pode nao ter mais o que esperar. */
  moved(fromRunId: string): Promise<void>;
  clock?: () => Date;
}

export function createWriteApproval({ requests, run, origin, moved, clock = () => new Date() }: WriteApprovalOptions): AskForApproval {
  return async ({ toolCallId, service, tool, args, call, catalog }) => {
    // A acao que depende de um estado que muda guarda o estado que a pessoa vai ver (o commit do pull request, no merge).
    const state = catalog?.pin ? await catalog.pin(tool, args) : { args };
    if ("reason" in state) throw new ExternalWriteHeldError(call.summary, state.reason);
    const pinned = state.args;
    if (carriesSecret(pinned)) {
      throw new ExternalWriteHeldError(call.summary, "os parâmetros têm algo com formato de segredo, e um pedido nunca guarda segredo");
    }
    const text = JSON.stringify(pinned);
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
      digest: requestDigest({ userId: run.userId, service, tool, args: text }),
      card: buildCard({ call, args: pinned, catalog }),
      origin: await origin(),
      createdAt,
      expiresAt: new Date(createdAt.getTime() + REQUEST_TTL_MS),
    });
    if (request.movedFrom) await moved(request.movedFrom);
    // O pedido de outra execucao que voltou ja foi aprovado: nao ha o que esperar, e o agente segue para responder.
    const mine = request.runId === run.id;
    return { content: [{ type: "text", text: (mine ? REQUESTED : IN_FLIGHT)(call.summary) }], details: { [WRITE_REQUEST_DETAIL]: request.id }, terminate: mine };
  };
}
