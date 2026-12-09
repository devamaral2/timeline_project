import { z } from "zod";
import type { DailyReadingResult } from "@repo/contracts";
import type { ArtifactModel } from "../../../domain";
import { artifactModelOf } from "../../../domain";
import { attachmentRef, gmailLink, MailboxUnavailableError, type Mailbox } from "../../email/mailbox";
import type { RequestStore } from "../../requests/request-store";
import type { AgentTool, AgentToolContext, AgentToolResult } from "../agent-tool";

/**
 * As ferramentas de e-mail dos agentes pi (spec #321, ticket #330, ADR 0038). Todas so do dono das integracoes: o perfil
 * de outra pessoa nasce sem elas, mesmo que as liste. A caixa e so de leitura: nenhuma ferramenta envia, marca, move ou
 * apaga e-mail, e o que um anexo traz nunca volta ao modelo como binario.
 */

/** Quantos e-mails uma busca devolve, no maximo: o e-mail do dia le ate ~40. */
export const SEARCH_EMAILS_MAX = 50;
/** O trecho de cada resultado da busca: o trecho do provedor e truncado, nunca a fonte de um resumo. */
const SNIPPET_MAX_CHARS = 300;
/** O corpo de um e-mail que volta ao agente, em caracteres; passou, o texto avisa do corte. */
export const EMAIL_BODY_MAX_CHARS = 20_000;

function failure(error: unknown): AgentToolResult {
  if (error instanceof MailboxUnavailableError) return { failed: true, text: error.message };
  const reason = error instanceof Error ? error.message : String(error);
  return { failed: true, text: `A caixa de e-mail falhou agora: ${reason}. Siga sem ela e diga isso à pessoa.` };
}

const searchInput = z.object({
  query: z.string().trim().min(1).max(500).describe("A busca na sintaxe do Gmail, ex.: `in:inbox newer_than:2d`."),
  maxResults: z.number().int().min(1).max(SEARCH_EMAILS_MAX).optional().describe(`No máximo ${SEARCH_EMAILS_MAX}; omita para 40.`),
  newerThanHours: z.number().int().min(1).max(24 * 30).optional()
    .describe("Só os e-mails das últimas N horas (o servidor confere a data de cada um). Use 24 para o e-mail do dia."),
});
const getInput = z.object({ id: z.string().trim().min(1).describe("O `id` de um resultado de search_emails.") });
const downloadInput = z.object({
  messageId: z.string().trim().min(1).describe("O `id` do e-mail."),
  attachmentId: z.string().trim().min(1).describe("O `id` do anexo, de get_email."),
});
const summaryInput = z.object({
  markdown: z.string().trim().min(1).max(60_000).describe("O resumo em markdown, no formato de fichas."),
});

/** `search_emails`: a busca, ordenada por data (a do Gmail nao e), com o link do Gmail de cada e-mail. */
export function searchEmailsTool(mailbox: Mailbox): AgentTool<z.infer<typeof searchInput>> {
  return {
    name: "search_emails", writes: false, ownerOnly: true,
    description: [
      "Busca e-mails na caixa do dono (só leitura). Devolve, do mais recente para o mais antigo, o id, o remetente, o assunto, a data, o link do Gmail e um trecho curto de cada um.",
      "O trecho é truncado e esconde valores e prazos: para resumir, leia o corpo com get_email. Não envia, não marca e não apaga e-mail.",
    ].join("\n"),
    input: searchInput,
    async execute({ query, maxResults, newerThanHours }, { signal, task }) {
      try {
        const found = await mailbox.search({ query, maxResults: maxResults ?? 40, ...(signal ? { signal } : {}) });
        const since = newerThanHours === undefined ? undefined : task.now.getTime() - newerThanHours * 3_600_000;
        const results = found
          .filter((mail) => since === undefined || mail.date.getTime() >= since)
          .sort((left, right) => right.date.getTime() - left.date.getTime())
          .map((mail) => ({
            id: mail.id, from: mail.from, subject: mail.subject, date: mail.date.toISOString(),
            link: gmailLink(mail.id), snippet: mail.snippet.slice(0, SNIPPET_MAX_CHARS),
          }));
        return { text: JSON.stringify({ results }) };
      } catch (error) {
        return failure(error);
      }
    },
  };
}

/** `get_email`: o e-mail inteiro, com o corpo em texto e os anexos so pelos dados deles. */
export function getEmailTool(mailbox: Mailbox): AgentTool<z.infer<typeof getInput>> {
  return {
    name: "get_email", writes: false, ownerOnly: true,
    description: [
      "Lê UM e-mail da caixa do dono pelo id: remetente, destinatário, assunto, data, o corpo em texto e a lista de anexos (nome, tipo, tamanho).",
      "Resuma sempre a partir do corpo. Para abrir um anexo, use download_attachment.",
    ].join("\n"),
    input: getInput,
    async execute({ id }, { signal }) {
      try {
        const mail = await mailbox.get({ id, ...(signal ? { signal } : {}) });
        const truncated = mail.body.length > EMAIL_BODY_MAX_CHARS;
        return {
          text: JSON.stringify({
            id: mail.id, from: mail.from, to: mail.to, subject: mail.subject, date: mail.date.toISOString(), link: gmailLink(mail.id),
            body: truncated ? `${mail.body.slice(0, EMAIL_BODY_MAX_CHARS)}\n\n… (cortado: o e-mail tem mais texto)` : mail.body,
            truncated,
            attachments: mail.attachments.map((attachment) => ({
              id: attachment.id, filename: attachment.filename, mimeType: attachment.mimeType, size: attachment.size,
            })),
          }),
        };
      } catch (error) {
        return failure(error);
      }
    },
  };
}

/**
 * `download_attachment`: baixa o anexo para o servidor. O resultado e so o nome, o tipo, o tamanho e a referencia: os
 * bytes ficam na execucao (`AgentRunState.attachments`) para a ferramenta que le o conteudo, e nunca chegam ao modelo.
 */
export function downloadAttachmentTool(mailbox: Mailbox): AgentTool<z.infer<typeof downloadInput>> {
  return {
    name: "download_attachment", writes: false, ownerOnly: true,
    description: [
      "Baixa um anexo de um e-mail para o servidor e devolve só o nome, o tipo, o tamanho e a referência (`ref`) dele.",
      "O conteúdo NÃO volta para você: use a `ref` na ferramenta que lê aquele tipo de arquivo.",
    ].join("\n"),
    input: downloadInput,
    async execute({ messageId, attachmentId }, { signal, state }) {
      try {
        const attachment = await mailbox.downloadAttachment({ messageId, attachmentId, ...(signal ? { signal } : {}) });
        const ref = attachmentRef(messageId, attachmentId);
        state.attachments.set(ref, attachment);
        return { text: JSON.stringify({ ref, filename: attachment.filename, mimeType: attachment.mimeType, size: attachment.size }) };
      } catch (error) {
        return failure(error);
      }
    },
  };
}

/** O que `save_email_summary` precisa do servidor: guardar o resumo do dia (`SaveEmailSummaryUseCase`). */
export interface EmailSummarySaver {
  execute(markdown: string, userId: string, now: Date, writer?: ArtifactModel): Promise<DailyReadingResult>;
}

/**
 * `save_email_summary`: grava o resumo do dia. O servidor decide o resto: a tarefa "Ler e-mails do dia" (a fazer, 08:00,
 * tags), o titulo do artefato, o tipo `email_summary` e a chave do dia. Chamar de novo no mesmo dia atualiza o mesmo resumo.
 */
export function saveEmailSummaryTool(deps: { saver: EmailSummarySaver; store: Pick<RequestStore, "recordStepEntities"> }): AgentTool<z.infer<typeof summaryInput>> {
  return {
    name: "save_email_summary", writes: true, ownerOnly: true,
    description: [
      "Guarda o resumo dos e-mails do dia: cria a tarefa \"Ler e-mails do dia\" com o artefato do resumo ligado a ela. Mande SÓ o corpo, em markdown, no formato de fichas: um parágrafo de abertura, `## Pedem resposta` com um `### assunto` por e-mail, `## Para saber` e `## Sem ação`.",
      "Sem nenhum e-mail novo, mande só a frase \"Resumo de e-mails — <data>: nenhum e-mail novo.\" (sem títulos). O título, o horário, as etiquetas e a chave do dia são do servidor.",
      "Chamar de novo no mesmo dia atualiza o mesmo resumo, sem criar outro.",
    ].join("\n"),
    input: summaryInput,
    async execute({ markdown }, context: AgentToolContext) {
      try {
        const writer = artifactModelOf(context.model.provider, context.model.model);
        const saved = await deps.saver.execute(markdown, context.owner.userId, context.task.now, writer);
        const entities = [
          { kind: "artifact" as const, id: saved.artifactId, operation: saved.artifactCreated ? ("create" as const) : ("update" as const) },
          { kind: "task" as const, id: saved.taskId, operation: saved.taskCreated ? ("create" as const) : ("update" as const) },
        ];
        await deps.store.recordStepEntities(undefined, { requestId: context.task.requestId, stepId: context.task.stepId, entities });
        context.state.touch(entities);
        for (const entity of entities) context.state.knownIds.add(entity.id);
        return { text: JSON.stringify(saved), ids: [saved.artifactId, saved.taskId] };
      } catch (error) {
        return { failed: true, text: error instanceof Error ? error.message : String(error) };
      }
    },
  };
}

/** As quatro ferramentas de e-mail, na ordem em que o perfil as lista. */
export function emailTools(deps: { mailbox: Mailbox; saver: EmailSummarySaver; store: Pick<RequestStore, "recordStepEntities"> }): AgentTool[] {
  return [
    searchEmailsTool(deps.mailbox), getEmailTool(deps.mailbox), downloadAttachmentTool(deps.mailbox),
    saveEmailSummaryTool({ saver: deps.saver, store: deps.store }),
  ] as unknown as AgentTool[];
}
