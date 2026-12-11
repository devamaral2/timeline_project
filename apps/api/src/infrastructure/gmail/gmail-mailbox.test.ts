import { describe, expect, test } from "vitest";
import { MailboxUnavailableError } from "../../api-core/email/mailbox";
import { GmailMailbox } from "./gmail-mailbox";

const b64 = (text: string | Uint8Array) => Buffer.from(text).toString("base64url");

const CREDENTIALS = { clientId: "client", clientSecret: "secret", refreshToken: "refresh" };

/** Um Gmail falso: responde pelo caminho e guarda cada chamada, com o metodo e o que foi enviado. */
function fakeGoogle(routes: Record<string, unknown>) {
  const calls: { method: string; url: string; authorization: string | null; body: string }[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    calls.push({ method: init?.method ?? "GET", url, authorization: new Headers(init?.headers).get("authorization"), body: String(init?.body ?? "") });
    if (url === "https://oauth2.googleapis.com/token") return Response.json({ access_token: "token-de-acesso", expires_in: 3600 });
    const route = Object.entries(routes).find(([path]) => url.includes(path));
    return route ? Response.json(route[1]) : Response.json({}, { status: 404 });
  };
  return { fetcher, calls };
}

const FULL = {
  id: "m1", threadId: "t1", snippet: "trecho", internalDate: "1700000000000",
  payload: {
    mimeType: "multipart/mixed",
    headers: [
      { name: "From", value: "Banco <aviso@banco.example>" }, { name: "To", value: "dono@example.com" },
      { name: "Subject", value: "Compra aprovada" }, { name: "Date", value: "Mon, 08 Dec 2026 07:10:00 -0300" },
    ],
    parts: [
      { mimeType: "multipart/alternative", parts: [
        { mimeType: "text/plain", body: { data: b64("Compra de R$ 42,00 aprovada.") } },
        { mimeType: "text/html", body: { data: b64("<p>Compra de <b>R$ 42,00</b> aprovada.</p>") } },
      ] },
      { mimeType: "application/octet-stream", filename: "sessao.fit", body: { attachmentId: "att-1", size: 4 } },
    ],
  },
};

describe("GmailMailbox", () => {
  test("a busca lista os e-mails com os cabeçalhos, só com GET e o token de acesso do refresh token", async () => {
    const google = fakeGoogle({
      "/messages?": { messages: [{ id: "m1" }] },
      "/messages/m1?format=metadata": { ...FULL, payload: { headers: FULL.payload.headers } },
    });

    const found = await new GmailMailbox(CREDENTIALS, google.fetcher).search({ query: "in:inbox newer_than:2d", maxResults: 10 });

    expect(found).toEqual([{
      id: "m1", threadId: "t1", from: "Banco <aviso@banco.example>", subject: "Compra aprovada",
      date: new Date("2026-12-08T10:10:00.000Z"), snippet: "trecho",
    }]);
    const token = google.calls[0];
    expect(token?.method).toBe("POST");
    expect(token?.body).toContain("grant_type=refresh_token");
    const api = google.calls.slice(1);
    expect(api.every((call) => call.method === "GET" && call.authorization === "Bearer token-de-acesso")).toBe(true);
    expect(api[0]?.url).toContain("q=in%3Ainbox+newer_than%3A2d");
  });

  test("get prefere o text/plain, e os anexos vêm só pelos dados deles", async () => {
    const google = fakeGoogle({ "/messages/m1?format=full": FULL });

    const message = await new GmailMailbox(CREDENTIALS, google.fetcher).get({ id: "m1" });

    expect(message.body).toBe("Compra de R$ 42,00 aprovada.");
    expect(message.to).toBe("dono@example.com");
    expect(message.attachments).toEqual([{ id: "att-1", filename: "sessao.fit", mimeType: "application/octet-stream", size: 4 }]);
  });

  test("sem text/plain, o corpo é o HTML sem marcação", async () => {
    const html = { ...FULL, payload: { ...FULL.payload, parts: [{ mimeType: "text/html", body: { data: b64("<p>Olá &amp; bem-vindo</p><style>x{}</style>") } }] } };
    const google = fakeGoogle({ "/messages/m1?format=full": html });

    expect((await new GmailMailbox(CREDENTIALS, google.fetcher).get({ id: "m1" })).body).toBe("Olá & bem-vindo");
  });

  test("o anexo volta com os bytes e o nome", async () => {
    const google = fakeGoogle({
      "/messages/m1/attachments/att-1": { size: 4, data: b64(new Uint8Array([1, 2, 3, 4])) },
      "/messages/m1?format=full": FULL,
    });

    const attachment = await new GmailMailbox(CREDENTIALS, google.fetcher).downloadAttachment({ messageId: "m1", attachmentId: "att-1" });

    expect(attachment).toMatchObject({ filename: "sessao.fit", mimeType: "application/octet-stream", size: 4 });
    expect([...attachment.data]).toEqual([1, 2, 3, 4]);
  });

  test("sem as credenciais a caixa não está ligada e nada sai da máquina", async () => {
    const google = fakeGoogle({});

    await expect(new GmailMailbox({ clientId: "client", clientSecret: undefined, refreshToken: "r" }, google.fetcher).search({ query: "x", maxResults: 1 }))
      .rejects.toBeInstanceOf(MailboxUnavailableError);
    expect(google.calls).toHaveLength(0);
  });

  test("o token vale para as chamadas seguintes, sem pedir outro", async () => {
    const google = fakeGoogle({ "/messages/m1?format=full": FULL });
    const mailbox = new GmailMailbox(CREDENTIALS, google.fetcher);

    await mailbox.get({ id: "m1" });
    await mailbox.get({ id: "m1" });

    expect(google.calls.filter((call) => call.url.endsWith("/token"))).toHaveLength(1);
  });
});
