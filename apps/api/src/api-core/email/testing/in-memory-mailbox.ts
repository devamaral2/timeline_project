import { MailboxUnavailableError, type MailAttachment, type MailMessage, type Mailbox, type MailSummary } from "../mailbox";

/**
 * A caixa falsa dos testes (spec #321): guarda os e-mails combinados, com os bytes dos anexos, e registra o que o agente
 * pediu. Devolve a busca na ordem em que os e-mails foram guardados (como o Gmail, nao ordenada por data) e nunca sai da
 * maquina. `unavailable` imita um ambiente sem credenciais.
 */
export class InMemoryMailbox implements Mailbox {
  readonly messages: MailMessage[] = [];
  /** Os bytes de cada anexo, por `messageId:attachmentId`. */
  readonly attachmentData = new Map<string, MailAttachment>();
  readonly searches: string[] = [];
  readonly gets: string[] = [];
  readonly downloads: string[] = [];
  unavailable = false;

  /** Guarda um e-mail; o que o teste nao diz fica vazio. */
  add(message: Partial<MailMessage> & Pick<MailMessage, "id" | "date">): MailMessage {
    const full: MailMessage = {
      threadId: message.id, from: "Fulano <fulano@example.com>", to: "dono@example.com", subject: `Assunto ${message.id}`,
      snippet: "", body: "", attachments: [], ...message,
    };
    this.messages.push(full);
    return full;
  }

  addAttachment(messageId: string, attachment: { id: string; filename: string; mimeType: string; data: Uint8Array }): void {
    const message = this.messages.find((candidate) => candidate.id === messageId);
    if (!message) throw new Error(`e-mail fora da fixture: ${messageId}`);
    const size = attachment.data.byteLength;
    message.attachments.push({ id: attachment.id, filename: attachment.filename, mimeType: attachment.mimeType, size });
    this.attachmentData.set(`${messageId}:${attachment.id}`, { filename: attachment.filename, mimeType: attachment.mimeType, size, data: attachment.data });
  }

  /** Quantas chamadas a caixa recebeu, de qualquer tipo. */
  get calls(): number {
    return this.searches.length + this.gets.length + this.downloads.length;
  }

  async search(input: { query: string; maxResults: number }): Promise<MailSummary[]> {
    this.searches.push(input.query);
    if (this.unavailable) throw new MailboxUnavailableError();
    return this.messages.slice(0, input.maxResults).map(({ body: _body, to: _to, attachments: _attachments, ...summary }) => summary);
  }

  async get(input: { id: string }): Promise<MailMessage> {
    this.gets.push(input.id);
    if (this.unavailable) throw new MailboxUnavailableError();
    const message = this.messages.find((candidate) => candidate.id === input.id);
    if (!message) throw new Error(`e-mail fora da fixture: ${input.id}`);
    return message;
  }

  async downloadAttachment(input: { messageId: string; attachmentId: string }): Promise<MailAttachment> {
    this.downloads.push(`${input.messageId}:${input.attachmentId}`);
    if (this.unavailable) throw new MailboxUnavailableError();
    const attachment = this.attachmentData.get(`${input.messageId}:${input.attachmentId}`);
    if (!attachment) throw new Error(`anexo fora da fixture: ${input.messageId}:${input.attachmentId}`);
    return attachment;
  }

  reset(): void {
    this.messages.length = 0;
    this.attachmentData.clear();
    this.searches.length = 0;
    this.gets.length = 0;
    this.downloads.length = 0;
    this.unavailable = false;
  }
}
