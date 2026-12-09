/**
 * A porta da caixa de e-mail do dono (spec #321, ADR 0038): as ferramentas `search_emails`, `get_email` e
 * `download_attachment` dos agentes pi falam so com ela. O provedor (hoje o Gmail, escopo `gmail.readonly`) fica atras da
 * porta; os testes usam uma caixa falsa. So le: nada aqui envia, marca, move ou apaga e-mail.
 */

/** O que a busca mostra de cada e-mail; o corpo vem de `get`. */
export interface MailSummary {
  id: string;
  threadId: string;
  from: string;
  subject: string;
  /** Quando o e-mail chegou (o cabecalho `Date`). A busca do Gmail NAO vem ordenada por ele. */
  date: Date;
  /** O trecho que o provedor mostra: truncado, nunca a fonte de um resumo. */
  snippet: string;
}

export interface MailAttachmentInfo {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
}

/** Um e-mail inteiro: o corpo em texto (sem HTML) e os anexos, so pelos dados deles. */
export interface MailMessage extends MailSummary {
  to: string;
  body: string;
  attachments: MailAttachmentInfo[];
}

/** Os bytes de um anexo. Ficam no servidor: o modelo recebe so o texto que uma ferramenta tira deles. */
export interface MailAttachment {
  filename: string;
  mimeType: string;
  size: number;
  data: Uint8Array;
}

export interface Mailbox {
  /** `query` na sintaxe do Gmail (`in:inbox newer_than:2d`). A ordem do resultado e a do provedor. */
  search(input: { query: string; maxResults: number; signal?: AbortSignal }): Promise<MailSummary[]>;
  get(input: { id: string; signal?: AbortSignal }): Promise<MailMessage>;
  downloadAttachment(input: { messageId: string; attachmentId: string; signal?: AbortSignal }): Promise<MailAttachment>;
}

/** Sem caixa neste ambiente (faltam as credenciais) ou o provedor recusou: o motivo e para o agente, que segue sem ela. */
export class MailboxUnavailableError extends Error {
  constructor(message = "A caixa de e-mail não está ligada neste ambiente.") {
    super(message);
    this.name = "MailboxUnavailableError";
  }
}

/** O endereco de um e-mail no Gmail, para a ficha do resumo abrir a conversa com um toque. */
export function gmailLink(messageId: string): string {
  return `https://mail.google.com/mail/u/0/#inbox/${encodeURIComponent(messageId)}`;
}

/** Um anexo baixado na execucao tem esta referencia: da para baixa-lo de novo depois de uma retomada. */
export function attachmentRef(messageId: string, attachmentId: string): string {
  return `${messageId}:${attachmentId}`;
}

/** O contrario de `attachmentRef`; `undefined` para o que nao e uma referencia. */
export function parseAttachmentRef(ref: string): { messageId: string; attachmentId: string } | undefined {
  const separator = ref.indexOf(":");
  if (separator <= 0 || separator === ref.length - 1) return undefined;
  return { messageId: ref.slice(0, separator), attachmentId: ref.slice(separator + 1) };
}
