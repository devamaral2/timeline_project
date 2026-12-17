import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type AgentService, createAgentService } from "./server";

let service: AgentService;
let url: string;
beforeEach(async () => {
  service = createAgentService();
  url = `http://127.0.0.1:${await service.listen()}`;
});
afterEach(() => service.close());

describe("o servico do box", () => {
  it("GET /health responde ok sem credencial", async () => {
    const response = await fetch(`${url}/health`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });

  it("outra rota e 404: o WebSocket do laco do agente deixou de existir aqui (o laco roda no worker)", async () => {
    expect((await fetch(`${url}/v1/runs`)).status).toBe(404);
    expect((await fetch(`${url}/outra`)).status).toBe(404);
  });
});
