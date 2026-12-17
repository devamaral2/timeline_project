import { describe, expect, it } from "vitest";
import { EMAIL_ONLY_PROMPT, hasEmailCommand, promptOf, withoutEmailCommand } from "../chat-turn/commands";
import { createGmailCapability, GMAIL_NOT_CONFIGURED, GMAIL_NOT_CONNECTED, type GmailPort } from "./gmail-capability";

function fixture(port: GmailPort | undefined, confirmLease?: () => Promise<void>) {
  const meta: Record<string, unknown> = {};
  const store = {
    runs: {
      get: async () => ({ meta }),
      setMeta: async (_id: string, patch: Record<string, unknown>) => void Object.assign(meta, patch),
    },
  };
  const capability = createGmailCapability({ port, store: store as never, run: { id: "run-1", userId: "user-1" }, confirmLease });
  const tool = (name: string) => {
    const found = (capability.tools ?? []).find((candidate) => candidate.name === name);
    if (!found) throw new Error(name);
    return (id: string, params: Record<string, unknown>, signal?: AbortSignal) =>
      found.execute(id, params as never, signal as never, undefined as never) as Promise<{ content: { text: string }[] }>;
  };
  return { tool };
}

describe("comando /email", () => {
  it("reconhece o prefixo e tira do pedido", () => {
    expect(hasEmailCommand("/email resuma os nao lidos")).toBe(true);
    expect(hasEmailCommand("  /Gmail")).toBe(true);
    expect(hasEmailCommand("mande um email")).toBe(false);
    expect(promptOf("/email resuma os nao lidos")).toBe("resuma os nao lidos");
    expect(withoutEmailCommand("/email")).toBe(EMAIL_ONLY_PROMPT);
  });

  it("reconhece o /email depois do fallback:, como o pedido que o agente recebe", () => {
    expect(hasEmailCommand("fallback: /email resuma os nao lidos")).toBe(true);
    expect(promptOf("fallback: /email resuma os nao lidos")).toBe("resuma os nao lidos");
    expect(hasEmailCommand("fallback: pesquise o dolar")).toBe(false);
  });
});

describe("capability do Gmail", () => {
  it("busca como o usuario do turno, limitando o numero de emails", async () => {
    const calls: unknown[][] = [];
    const { tool } = fixture({
      execute: async (...args) => {
        calls.push(args);
        return { messages: [] };
      },
    });
    await tool("search_emails")("c1", { query: "is:unread", maxResults: 999 });
    expect(calls[0]).toEqual(["user-1", "GMAIL_FETCH_EMAILS", { query: "is:unread", max_results: 25 }]);
  });

  it("nao tem ferramenta de envio: o dono envia o rascunho pelo Gmail", () => {
    const capability = createGmailCapability({ port: undefined, store: {} as never, run: { id: "run-1", userId: "user-1" } });
    expect((capability.tools ?? []).map((tool) => tool.name)).toEqual(["search_emails", "read_email", "draft_email"]);
    expect(capability.instruction).not.toContain("send_email");
  });

  it("nao cria o mesmo rascunho duas vezes na mesma chamada", async () => {
    let sent = 0;
    const { tool } = fixture({
      execute: async () => {
        sent++;
        return { ok: true };
      },
    });
    const args = { to: "a@b.com", subject: "oi", body: "texto" };
    await tool("draft_email")("c1", args);
    await tool("draft_email")("c1", args);
    expect(sent).toBe(1);
  });

  it("a tentativa que perdeu o lease ou foi cancelada nao rascunha", async () => {
    let calls = 0;
    const { tool } = fixture({
      execute: async () => {
        calls++;
        return { ok: true };
      },
    });
    const lost = new Error("lease perdido");
    const controller = new AbortController();
    controller.abort(lost);
    const args = { to: "a@b.com", subject: "oi", body: "texto" };
    await expect(tool("draft_email")("c1", args, controller.signal)).rejects.toBe(lost);
    await expect(tool("draft_email")("c2", args, controller.signal)).rejects.toBe(lost);
    expect(calls).toBe(0);
  });

  it("confirma o lease no banco antes de cada escrita; sem ele, nao rascunha nem envia", async () => {
    let calls = 0;
    let confirmed = 0;
    let held = true;
    const lost = new Error("lease perdido");
    const { tool } = fixture(
      {
        execute: async () => {
          calls++;
          return { ok: true };
        },
      },
      async () => {
        confirmed++;
        if (!held) throw lost;
      },
    );
    const args = { to: "a@b.com", subject: "oi", body: "texto" };
    await tool("draft_email")("c1", args);
    expect([confirmed, calls]).toEqual([1, 1]);
    await tool("search_emails")("c2", { query: "oi" });
    expect(confirmed).toBe(1);

    held = false;
    await expect(tool("draft_email")("c3", args)).rejects.toBe(lost);
    await expect(tool("draft_email")("c4", args)).rejects.toBe(lost);
    expect(calls).toBe(2);
  });

  it("o cancelamento que chega enquanto o lease e renovado impede o rascunho e o envio", async () => {
    let calls = 0;
    let renewals = 0;
    // Um controlador por operacao: cada uma entra com o signal ativo e so e cancelada durante a renovacao.
    let controller = new AbortController();
    const cancelled = new Error("cancelado");
    const { tool } = fixture(
      {
        execute: async () => {
          calls++;
          return { ok: true };
        },
      },
      async () => {
        renewals++;
        controller.abort(cancelled);
      },
    );
    const args = { to: "a@b.com", subject: "oi", body: "texto" };
    await expect(tool("draft_email")("c1", args, controller.signal)).rejects.toBe(cancelled);
    controller = new AbortController();
    await expect(tool("draft_email")("c2", args, controller.signal)).rejects.toBe(cancelled);
    expect(renewals).toBe(2);
    expect(calls).toBe(0);
  });

  it("rascunhar nao se repete na retomada: o resultado de uma chamada interrompida e incerto", () => {
    const capability = createGmailCapability({ port: undefined, store: {} as never, run: { id: "run-1", userId: "user-1" } });
    const replayOf = (name: string) => (capability.tools ?? []).find((tool) => tool.name === name)?.replay;
    expect(replayOf("draft_email")).toBe("never");
    expect(replayOf("search_emails")).toBeUndefined();
  });

  it("avisa quando nao ha chave ou conexao", async () => {
    expect((await fixture(undefined).tool("search_emails")("c1", {})).content[0]?.text).toBe(GMAIL_NOT_CONFIGURED);
    const refused = fixture({ execute: async () => Promise.reject(new Error("No connected account found")) });
    expect((await refused.tool("read_email")("c1", { messageId: "m1" })).content[0]?.text).toBe(GMAIL_NOT_CONNECTED);
  });
});
