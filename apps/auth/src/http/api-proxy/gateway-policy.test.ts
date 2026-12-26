import { describe, expect, it } from "vitest";
import { ACCESS_RESOURCES } from "../../auth-core/security/authorization.service";
import { policyFor, sharedReadResourceFor } from "./gateway-policy";

const ROTA_ANTIGA = "/api/events"; // a rota antiga: o gateway deve recusá-la

describe("policyFor", () => {
  it.each([
    ["/api/tasks", "task"],
    ["/api/tasks/task-1", "task"],
    ["/api/tasks/sleep-night", "task"],
    ["/api/tasks/workout", "task"],
    ["/api/tasks/task-1/deploy", "task"],
    ["/api/tasks/task-1/deploy/steps/unit/log", "task"],
    ["/api/projects", "task"],
    ["/api/projects/01J0000000000000000000000", "task"],
    ["/api/tags", "tag"],
    ["/api/artifacts", "artifact"],
    ["/api/artifacts/artifact-1", "artifact"],
    ["/api/recurrences", "recurrence"],
    ["/api/ai/chat", "agent"],
    ["/api/requests", "agent"],
    ["/api/requests/request-1/steps", "agent"],
    ["/api/agent-runs/run-1/situation", "agent"],
    ["/api/threads", "agent"],
    ["/api/threads/thread-1/situation", "agent"],
    ["/api/ai/repositories", "agent"],
    ["/api/ai/repositories/ana/app", "agent"],
    ["/api/external-writes", "agent"],
    ["/api/external-writes/request-1/approval", "agent"],
    ["/api/external-writes/request-1/permission", "agent"],
    ["/api/ai/permissions", "agent"],
    ["/api/ai/permissions/github/pull_request.merge/ana/app", "agent"],
  ])("maps %s to the %s resource", (path, resource) => {
    expect(policyFor("GET", path).resource).toBe(resource);
  });

  it.each([
    ["GET", "read"],
    ["POST", "create"],
    ["PATCH", "update"],
    ["PUT", "update"],
    ["DELETE", "delete"],
  ])("maps %s on artifacts to the %s action", (method, action) => {
    expect(policyFor(method, "/api/artifacts")).toEqual({ resource: "artifact", action });
  });

  it("treats reading the deploy detail of a task as reading a task", () => {
    expect(policyFor("GET", "/api/tasks/task-1/deploy")).toEqual({ resource: "task", action: "read" });
  });

  it("keeps the deploy detail closed to the visitor with the agenda link", () => {
    expect(sharedReadResourceFor("GET", "/api/tasks/task-1")).toBe("task");
    expect(sharedReadResourceFor("GET", "/api/tasks/task-1/deploy")).toBeNull();
    expect(sharedReadResourceFor("GET", "/api/tasks/task-1/deploy/steps/unit/log")).toBeNull();
  });

  it("opens the project mark catalog to the visitor, read only, and no other project route", () => {
    expect(policyFor("GET", "/api/projects/mark-catalog")).toEqual({ resource: "task", action: "read" });
    expect(sharedReadResourceFor("GET", "/api/projects/mark-catalog")).toBe("task");
    expect(sharedReadResourceFor("POST", "/api/projects/mark-catalog")).toBeNull();
    expect(sharedReadResourceFor("GET", "/api/projects")).toBeNull();
    expect(sharedReadResourceFor("GET", "/api/projects/mark-catalog-x")).toBeNull();
  });

  it("treats saving a night of sleep as creating a task", () => {
    expect(policyFor("POST", "/api/tasks/sleep-night")).toEqual({ resource: "task", action: "create" });
  });

  it.each([
    ["GET", "read"],
    ["POST", "execute"],
  ])("maps %s on requests to the %s action of the agent resource", (method, action) => {
    expect(policyFor(method, "/api/requests")).toEqual({ resource: "agent", action });
  });

  it.each([
    ["GET", "/api/agent-runs", "read"],
    ["POST", "/api/agent-runs", "execute"],
    ["GET", "/api/agent-runs/run-1", "read"],
    ["GET", "/api/agent-runs/run-1/updates", "read"],
    ["GET", "/api/agent-runs/run-1/stream", "read"],
    ["POST", "/api/agent-runs/run-1/cancel", "execute"],
  ])("maps %s %s on agent runs to the %s action of the agent resource, closed to the visitor", (method, path, action) => {
    expect(policyFor(method, path)).toEqual({ resource: "agent", action });
    expect(sharedReadResourceFor(method, path)).toBeNull();
  });

  it("asks for the permission of a request to the assistant to create or run a scheduled task, closed to the visitor", () => {
    expect(policyFor("POST", "/api/requests/scheduled")).toEqual(policyFor("POST", "/api/requests"));
    expect(policyFor("POST", "/api/requests/scheduled/task-1/runs")).toEqual(policyFor("POST", "/api/requests"));
    expect(policyFor("POST", "/api/requests/scheduled/task-1/activation")).toEqual(policyFor("POST", "/api/requests"));
    expect(policyFor("GET", "/api/requests/scheduled")).toEqual({ resource: "agent", action: "read" });
    expect(policyFor("GET", "/api/requests/scheduled/task-1")).toEqual({ resource: "agent", action: "read" });
    expect(sharedReadResourceFor("GET", "/api/requests/scheduled/task-1")).toBeNull();
  });

  it("asks for a write permission on the agent to edit or delete a scheduled task", () => {
    // No recurso `agent`, toda ação que não é leitura exige o mesmo de criar: quem escreve.
    expect(policyFor("PUT", "/api/requests/scheduled/task-1")).toEqual({ resource: "agent", action: "update" });
    expect(policyFor("DELETE", "/api/requests/scheduled/task-1")).toEqual({ resource: "agent", action: "delete" });
    expect(sharedReadResourceFor("DELETE", "/api/requests/scheduled/task-1")).toBeNull();
  });

  it("refuses the removed old task and note routes", () => {
    expect(() => policyFor("GET", ROTA_ANTIGA)).toThrow(`No gateway policy for ${ROTA_ANTIGA}`);
    expect(() => policyFor("POST", ROTA_ANTIGA)).toThrow(`No gateway policy for ${ROTA_ANTIGA}`);
    expect(() => policyFor("GET", `${ROTA_ANTIGA}/task-1`)).toThrow(`No gateway policy for ${ROTA_ANTIGA}/task-1`);
    expect(() => policyFor("GET", "/api/notes")).toThrow("No gateway policy for /api/notes");
    expect(() => policyFor("GET", "/api/notes/note-1")).toThrow("No gateway policy for /api/notes/note-1");
  });

  it("refuses paths and methods without a policy", () => {
    expect(() => policyFor("GET", "/api/unknown")).toThrow("No gateway policy for /api/unknown");
    expect(() => policyFor("TRACE", "/api/artifacts")).toThrow("No gateway policy for TRACE /api/artifacts");
  });

  it("keeps the access resources in step with the policy", () => {
    expect(ACCESS_RESOURCES).toContain("artifact");
    expect(ACCESS_RESOURCES).toEqual(["task", "tag", "artifact", "recurrence", "agent"]);
    expect(ACCESS_RESOURCES).not.toContain("note");
  });
});
