import { describe, expect, test, vi } from "vitest";
import { HttpError } from "../common/http-errors";
import { authenticateRequest } from "../http/request-identity/gateway-identity";
import type { AuthBadgeClaims } from "@repo/runtime/auth-badge";
import { GetArtifactUseCase } from "./get-artifact/get-artifact.usecase";
import { GetTaskUseCase } from "./get-task/get-task.usecase";
import { ListAgendaTasksUseCase } from "./list-agenda-tasks/list-agenda-tasks.usecase";
import { ListArtifactsUseCase } from "./list-artifacts/list-artifacts.usecase";
import { ListTrackedTasksUseCase } from "./list-tracked-tasks/list-tracked-tasks.usecase";

/** O que o cracha diz do visitante com o link da agenda: a pessoa e o dono do link, com a credencial `share-link`. */
const claims: AuthBadgeClaims = { userId: "owner", credential: "share-link", sessionId: undefined, admin: false, permission: undefined, runId: undefined };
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
    expect(authenticateRequest("gateway-session", claims, { sharedRead: true })).toEqual({ userId: "owner", credential: "share-link", shared: true });
    expect(statusOf(() => authenticateRequest("gateway-session", claims))).toBe(403);
    expect(statusOf(() => authenticateRequest("transcription-device-key", { ...claims, permission: "transcription:work" }, { sharedRead: true }))).toBe(403);
  });

  test("uma credencial desconhecida não vira sessão comum", () => {
    expect(statusOf(() => authenticateRequest("gateway-session", { ...claims, credential: "outra" }, { sharedRead: true }))).toBe(403);
  });
});

const link = () => ({ taskId: "human-task", relation: "creates", name: "human name", kind: "common" });
const artifact = (id: string, type: string) => ({
  id, userId: "owner", name: id, type, schemaVersion: 1, data: { body: "texto" }, isGlobal: false, derived: false,
  tags: [], revision: 1, createdAt: new Date(0), updatedAt: new Date(0),
});
const projects = { byIds: async () => new Map() };
const artifacts = [artifact("nota", "text"), artifact("roteador", "router"), artifact("skill", "skill"), artifact("agente", "agent")];
const links = { linksOf: async () => new Map([["nota", [link()]]]) };

describe("o que o visitante lê dos artefatos", () => {
  const list = new ListArtifactsUseCase({ listByUserId: async () => artifacts, listGlobal: async () => [] } as never, links as never, projects);

  test("não vê a configuração do agente", async () => {
    const seen = await list.execute({}, visitor);
    expect(seen.map((item) => item.id)).toEqual(["nota"]);
    expect(seen[0]?.tasks?.map((item) => item.taskId)).toEqual(["human-task"]);
    expect((await list.execute({}, owner)).map((item) => item.id)).toEqual(["nota", "roteador", "skill", "agente"]);
  });

  test("abrir por id um artefato do agente responde como inexistente", async () => {
    const get = new GetArtifactUseCase({ findById: async (id: string) => artifacts.find((item) => item.id === id) } as never, links as never, projects);
    await expect(get.execute({ artifactId: "skill" }, visitor)).resolves.toBeNull();
    await expect(get.execute({ artifactId: "nota" }, visitor)).resolves.toMatchObject({ tasks: [{ taskId: "human-task" }] });
  });
});

describe("o que o visitante lê das tarefas", () => {
  test("as listas leem as tarefas do dono, com as séries do dono já geradas", async () => {
    const materialize = vi.fn(async () => undefined);
    const agenda = vi.fn(async () => ({ items: [] }));
    const tracked = vi.fn(async () => []);
    const listAgenda = new ListAgendaTasksUseCase({ agenda } as never, { materialize });
    const listTracked = new ListTrackedTasksUseCase({ tracked } as never, { materialize });

    await listAgenda.execute({ to: new Date("2027-01-01") }, visitor);
    await listTracked.execute({}, visitor);

    // Sem gerar, o visitante não veria as tarefas recorrentes de um dia que o dono ainda não abriu.
    expect(materialize).toHaveBeenCalledTimes(2);
    expect(agenda).toHaveBeenCalledWith(expect.objectContaining({ userId: "owner" }));
    expect(tracked).toHaveBeenCalledWith(expect.objectContaining({ userId: "owner" }));
  });

});
