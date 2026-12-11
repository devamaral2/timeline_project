import {
  MailboxUnavailableError, type MailAttachment, type MailAttachmentInfo, type MailMessage, type Mailbox, type MailSummary,
} from "../../api-core/email/mailbox";

/**
 * A caixa do Gmail do dono (spec #321, ADR 0038), pela API REST do Google e so de leitura: o escopo do token e
 * `gmail.readonly` e este adaptador so faz `GET`. O token de acesso nasce do refresh token de longa duracao (do
 * 1Password) e e renovado pouco antes de vencer. Sem as tres credenciais a caixa nao esta ligada.
 */

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API = "https://gmail.googleapis.com/gmail/v1/users/me";
/** Quantos e-mails a busca resolve ao mesmo tempo: a lista do Gmail traz so os ids. */
const METADATA_PARALLEL = 8;
/** Renova o token um pouco antes de vencer. */
const TOKEN_MARGIN_MS = 60_000;

export interface GmailCredentials {
  clientId: string | undefined;
  clientSecret: string | undefined;
  refreshToken: string | undefined;
}

interface Header { name: string; value: string }
interface Part {
  mimeType?: string;
  filename?: string;
  headers?: Header[];
  body?: { size?: number; data?: string; attachmentId?: string };
  parts?: Part[];
}
interface GmailMessage { id: string; threadId: string; snippet?: string; internalDate?: string; payload?: Part }

const decode = (data: string): Buffer => Buffer.from(data.replace(/-/g, "+").replace(/_/g, "/"), "base64");

const headerOf = (part: Part | undefined, name: string): string =>
  part?.headers?.find((header) => header.name.toLowerCase() === name)?.value ?? "";

/** O HTML de um e-mail sem marcacao: o que sobra e o texto que o agente le (so quando nao ha `text/plain`). */
function htmlToText(html: string): string {
  return html
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** O corpo em texto de um e-mail: a primeira parte `text/plain` e, sem ela, a `text/html` sem marcacao. */
function bodyOf(part: Part | undefined): string {
  const plain = findPart(part, "text/plain");
  if (plain?.body?.data) return decode(plain.body.data).toString("utf8").trim();
  const html = findPart(part, "text/html");
  return html?.body?.data ? htmlToText(decode(html.body.data).toString("utf8")) : "";
}

function findPart(part: Part | undefined, mimeType: string): Part | undefined {
  if (!part) return undefined;
  if (part.mimeType === mimeType && part.body?.data && !part.filename) return part;
  for (const child of part.parts ?? []) {
    const found = findPart(child, mimeType);
    if (found) return found;
  }
  return undefined;
}

function attachmentsOf(part: Part | undefined, found: MailAttachmentInfo[] = []): MailAttachmentInfo[] {
  if (!part) return found;
  if (part.filename && part.body?.attachmentId) {
    found.push({ id: part.body.attachmentId, filename: part.filename, mimeType: part.mimeType ?? "application/octet-stream", size: part.body.size ?? 0 });
  }
  for (const child of part.parts ?? []) attachmentsOf(child, found);
  return found;
}

function summaryOf(message: GmailMessage): MailSummary {
  const header = headerOf(message.payload, "date");
  const parsed = header ? new Date(header) : undefined;
  const date = parsed && !Number.isNaN(parsed.getTime()) ? parsed : new Date(Number(message.internalDate ?? 0));
  return {
    id: message.id, threadId: message.threadId, from: headerOf(message.payload, "from"), subject: headerOf(message.payload, "subject"),
    date, snippet: message.snippet ?? "",
  };
}

export class GmailMailbox implements Mailbox {
  private token: { value: string; expiresAt: number } | undefined;

  constructor(private readonly credentials: GmailCredentials, private readonly fetcher: typeof fetch = (...args) => fetch(...args)) {}

  async search({ query, maxResults, signal }: { query: string; maxResults: number; signal?: AbortSignal }): Promise<MailSummary[]> {
    const list = await this.api<{ messages?: { id: string }[] }>(`/messages?${new URLSearchParams({ q: query, maxResults: String(maxResults) })}`, signal);
    const ids = (list.messages ?? []).map((message) => message.id);
    const summaries: MailSummary[] = [];
    for (let start = 0; start < ids.length; start += METADATA_PARALLEL) {
      const chunk = ids.slice(start, start + METADATA_PARALLEL);
      const loaded = await Promise.all(chunk.map((id) => this.api<GmailMessage>(
        `/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`, signal,
      )));
      summaries.push(...loaded.map(summaryOf));
    }
    return summaries;
  }

  async get({ id, signal }: { id: string; signal?: AbortSignal }): Promise<MailMessage> {
    const message = await this.api<GmailMessage>(`/messages/${encodeURIComponent(id)}?format=full`, signal);
    return {
      ...summaryOf(message), to: headerOf(message.payload, "to"), body: bodyOf(message.payload), attachments: attachmentsOf(message.payload),
    };
  }

  async downloadAttachment({ messageId, attachmentId, signal }: { messageId: string; attachmentId: string; signal?: AbortSignal }): Promise<MailAttachment> {
    const info = (await this.get({ id: messageId, ...(signal ? { signal } : {}) })).attachments.find((attachment) => attachment.id === attachmentId);
    const body = await this.api<{ data?: string; size?: number }>(
      `/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`, signal,
    );
    const data = decode(body.data ?? "");
    return { filename: info?.filename ?? "anexo", mimeType: info?.mimeType ?? "application/octet-stream", size: data.byteLength, data };
  }

  /** O token de acesso: o do refresh token, guardado ate perto de vencer. */
  private async accessToken(signal?: AbortSignal): Promise<string> {
    const { clientId, clientSecret, refreshToken } = this.credentials;
    if (!clientId || !clientSecret || !refreshToken) throw new MailboxUnavailableError();
    if (this.token && this.token.expiresAt - TOKEN_MARGIN_MS > Date.now()) return this.token.value;
    const response = await this.fetcher(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: "refresh_token" }),
      ...(signal ? { signal } : {}),
    });
    if (!response.ok) throw new MailboxUnavailableError(`O Google recusou as credenciais do Gmail (${response.status}). Renove o token do dono.`);
    const body = (await response.json()) as { access_token?: string; expires_in?: number };
    if (!body.access_token) throw new MailboxUnavailableError("O Google não devolveu o token de acesso do Gmail.");
    this.token = { value: body.access_token, expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000 };
    return this.token.value;
  }

  /** Um `GET` na API do Gmail. Nada aqui escreve. */
  private async api<T>(path: string, signal?: AbortSignal): Promise<T> {
    const token = await this.accessToken(signal);
    const response = await this.fetcher(`${API}${path}`, { method: "GET", headers: { authorization: `Bearer ${token}` }, ...(signal ? { signal } : {}) });
    if (!response.ok) throw new Error(`o Gmail respondeu ${response.status}`);
    return (await response.json()) as T;
  }
}
