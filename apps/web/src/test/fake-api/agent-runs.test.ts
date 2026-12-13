import { expect, test } from "vitest";
import { createFakeApi } from ".";
import { agentRunFixture, agentRunsArea } from "./agent-runs";
import { projectsArea } from "./projects";

const json = { "Content-Type": "application/json" };
const send = (api: ReturnType<typeof createFakeApi>, method: string, path: string, body?: unknown) =>
  api.authedFetch(path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: json });

test("a situacao so vale na execucao que acabou, fica em meta.situation e a execucao ausente e 404", async () => {
  const api = createFakeApi({
    areas: [agentRunsArea],
    seed: { "agent-runs": [agentRunFixture({ id: "done", status: "succeeded", meta: { title: "Tinta" } }), agentRunFixture({ id: "open", status: "running" })] },
  });

  await expect(send(api, "PUT", "/api/agent-runs/done/situation", { situation: "bookmarked" })).resolves.toMatchObject({ id: "done", meta: { title: "Tinta", situation: "bookmarked" } });
  await expect(send(api, "GET", "/api/agent-runs/done")).resolves.toMatchObject({ meta: { situation: "bookmarked" } });
  await expect(send(api, "PUT", "/api/agent-runs/open/situation", { situation: "reviewed" })).rejects.toMatchObject({ status: 409 });
  await expect(send(api, "PUT", "/api/agent-runs/nope/situation", { situation: "reviewed" })).rejects.toMatchObject({ status: 404 });
});

test("o turno entra na conversa semeada e herda o projeto; a que nao existe e a local sao 404, e outro projeto e 400", async () => {
  const conversations = [{ id: "c1", projectId: "p-casa", kind: "chat" }, { id: "c2", projectId: null, kind: "local" }];
  const api = createFakeApi({ areas: [agentRunsArea, projectsArea], seed: { "agent-conversations": conversations } });

  await expect(send(api, "POST", "/api/agent-runs", { prompt: "e agora?", conversationId: "c1" })).resolves.toMatchObject({ conversationId: "c1", projectId: "p-casa" });
  await expect(send(api, "POST", "/api/agent-runs", { prompt: "x", conversationId: "nope" })).rejects.toMatchObject({ status: 404 });
  await expect(send(api, "POST", "/api/agent-runs", { prompt: "x", conversationId: "c2" })).rejects.toMatchObject({ status: 404 });
  await expect(send(api, "POST", "/api/agent-runs", { prompt: "x", conversationId: "c1", projectId: "outro" })).rejects.toMatchObject({ status: 400 });
  await expect(send(api, "POST", "/api/agent-runs", { prompt: "solta" })).resolves.toMatchObject({ conversationId: null, phase: null, meta: {} });
});
