import { describe, expect, test, vi } from "vitest";
import { HttpError } from "../common/http-errors";
import { authenticateRequest } from "../http/request-identity/gateway-identity";
import { GetArtifactUseCase } from "./get-artifact/get-artifact.usecase";
import { GetTaskUseCase } from "./get-task/get-task.usecase";
import { ListAgendaTasksUseCase } from "./list-agenda-tasks/list-agenda-tasks.usecase";
import { ListArtifactsUseCase } from "./list-artifacts/list-artifacts.usecase";
import { ListTrackedTasksUseCase } from "./list-tracked-tasks/list-tracked-tasks.usecase";

const KEY = "gateway-key-with-at-least-32-characters";
const headers = { "x-auth-gateway-key": KEY, "x-auth-user-id": "owner", "x-auth-access": "shared" };
const visitor = { userId: "owner", shared: true };
const owner = { userId: "owner", sessionId: "session" };

const statusOf = (run: () => unknown): number => {
  try {
    run();
    return 200;
  } catch (error) {
    if (error instanceof HttpError) return error.status;
    throw error;
  }
};

describe("a identidade do visitante", () => {
  test("só entra numa rota marcada como leitura compartilhada", () => {
    expect(authenticateRequest("gateway-session", headers, KEY, { sharedRead: true })).toEqual({ userId: "owner", sessionId: undefined, shared: true });
    expect(statusOf(() => authenticateRequest("gateway-session", headers, KEY))).toBe(403);
    expect(statusOf(() => authenticateRequest("transcription-device-key", { ...headers, "x-auth-permissions": "transcription:work" }, KEY))).toBe(403);
  });

  test("um modo de acesso desconhecido não vira sessão comum", () => {
    expect(statusOf(() => authenticateRequest("gateway-session", { ...headers, "x-auth-access": "outro" }, KEY, { sharedRead: true }))).toBe(403);
  });
});

const link = (actor: "human" | "agent") => ({ taskId: `${actor}-task`, relation: "creates", name: `${actor} name`, actor, kind: actor === "human" ? "common" : "chat" });
const artifact = (id: string, type: string) => ({
  id, userId: "owner", name: id, type, schemaVersion: 1, data: { body: "texto" }, isGlobal: false, derived: false,
  tags: [], revision: 1, createdAt: new Date(0), updatedAt: new Date(0),
});
const projects = { byIds: async () => new Map() };
const artifacts = [artifact("nota", "text"), artifact("roteador", "router"), artifact("skill", "skill"), artifact("agente", "agent")];
const links = { linksOf: async () => new Map([["nota", [link("human"), link("agent")]]]) };

describe("o que o visitante lê dos artefatos", () => {
  const list = new ListArtifactsUseCase({ listByUserId: async () => artifacts, listGlobal: async () => [] } as never, links as never, projects);

  test("não vê a configuração do agente nem as tarefas de agente ligadas", async () => {
    const seen = await list.execute({}, visitor);
    expect(seen.map((item) => item.id)).toEqual(["nota"]);
    expect(seen[0]?.tasks?.map((item) => item.taskId)).toEqual(["human-task"]);
    await expect(list.execute({ taskId: "agent-task" }, visitor)).resolves.toEqual([]);
    expect((await list.execute({}, owner)).map((item) => item.id)).toEqual(["nota", "roteador", "skill", "agente"]);
  });

  test("abrir por id um artefato do agente responde como inexistente", async () => {
    const get = new GetArtifactUseCase({ findById: async (id: string) => artifacts.find((item) => item.id === id) } as never, links as never, projects);
    await expect(get.execute({ artifactId: "skill" }, visitor)).resolves.toBeNull();
    await expect(get.execute({ artifactId: "nota" }, visitor)).resolves.toMatchObject({ tasks: [{ taskId: "human-task" }] });
  });
});

describe("o que o visitante lê das tarefas", () => {
  test("as listas pedem só tarefas de pessoa, com as séries do dono já geradas", async () => {
    const materialize = vi.fn(async () => undefined);
    const agenda = vi.fn(async () => ({ items: [] }));
    const tracked = vi.fn(async () => []);
    const listAgenda = new ListAgendaTasksUseCase({ agenda } as never, { materialize });
    const listTracked = new ListTrackedTasksUseCase({ tracked } as never, { materialize });

    await listAgenda.execute({ to: new Date("2027-01-01") }, visitor);
    await listTracked.execute({}, visitor);
    await expect(listAgenda.execute({ actor: "agent" }, visitor)).resolves.toEqual({ items: [] });
    await expect(listTracked.execute({ actor: "agent" }, visitor)).resolves.toEqual([]);

    // Sem gerar, o visitante não veria as tarefas recorrentes de um dia que o dono ainda não abriu.
    expect(materialize).toHaveBeenCalledTimes(2);
    expect(agenda).toHaveBeenCalledTimes(1);
    expect(agenda).toHaveBeenCalledWith(expect.objectContaining({ actor: "human", userId: "owner" }));
    expect(tracked).toHaveBeenCalledTimes(1);
    expect(tracked).toHaveBeenCalledWith(expect.objectContaining({ actor: "human", userId: "owner" }));
  });

  test("uma tarefa de agente responde como inexistente", async () => {
    const get = new GetTaskUseCase(
      { findById: async () => ({ id: "t", userId: "owner", actor: "agent", artifactLinks: [] }) } as never,
      {} as never, {} as never, {} as never, {} as never,
    );
    await expect(get.execute({ taskId: "t" }, visitor)).resolves.toBeNull();
  });
});
