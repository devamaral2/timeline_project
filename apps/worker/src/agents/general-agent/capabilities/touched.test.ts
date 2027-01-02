import { describe, expect, it } from "vitest";
import { touchedBy } from "./touched";

const json = (value: unknown) => JSON.stringify(value);

describe("touchedBy: o que uma chamada de ferramenta do app tocou, lido do resultado (P2)", () => {
  it("create_task toca a tarefa criada", () => {
    expect(touchedBy("create_task", { name: "Pintar" }, json({ taskId: "t-1" }))).toEqual([{ kind: "task", id: "t-1", operation: "create", linkedTo: [] }]);
  });

  it("create_artifact toca o artefato criado, ligado as tarefas em que nasceu", () => {
    expect(touchedBy("create_artifact", { body: "x", taskIds: ["t-1", "t-2"] }, json({ artifactId: "a-1" }))).toEqual([
      {
        kind: "artifact",
        id: "a-1",
        operation: "create",
        linkedTo: [
          { kind: "task", id: "t-1" },
          { kind: "task", id: "t-2" },
        ],
      },
    ]);
  });

  it("update_task e update_artifact tocam a entidade que o argumento diz", () => {
    expect(touchedBy("update_task", { taskId: "t-1", expectedRevision: 2 }, json({ ok: true }))).toEqual([{ kind: "task", id: "t-1", operation: "update", linkedTo: [] }]);
    expect(touchedBy("update_artifact", { artifactId: "a-1", expectedRevision: 2 }, json({ ok: true }))).toEqual([
      { kind: "artifact", id: "a-1", operation: "update", linkedTo: [] },
    ]);
  });

  it("delete_task e delete_artifact tocam o que apagaram; o que ja nao existia e a serie nao tocam nada", () => {
    expect(touchedBy("delete_task", { id: "t-1" }, json({ id: "t-1", deleted: true }))).toEqual([{ kind: "task", id: "t-1", operation: "delete", linkedTo: [] }]);
    expect(touchedBy("delete_artifact", { id: "a-1" }, json({ id: "a-1", deleted: true }))).toEqual([{ kind: "artifact", id: "a-1", operation: "delete", linkedTo: [] }]);
    expect(touchedBy("delete_task", { id: "t-1" }, json({ id: "t-1", deleted: false, message: "gone" }))).toEqual([]);
    expect(touchedBy("delete_recurrence", { id: "r-1" }, json({ id: "r-1", deleted: true }))).toEqual([]);
  });

  it("apply_changes toca tudo o que o `touched` do resultado lista, com o nome e as ligacoes", () => {
    const touched = [
      { kind: "task", id: "t-1", name: "Almoco", operation: "create", linkedTo: [{ kind: "artifact", id: "a-1" }] },
      { kind: "artifact", id: "a-1", name: "Arroz", artifactType: "food", operation: "create", linkedTo: [{ kind: "task", id: "t-1" }] },
      { kind: "task", id: "t-9", name: "Velha", operation: "update", linkedTo: [] },
    ];

    expect(touchedBy("apply_changes", { tasks: [] }, json({ replayed: false, touched, message: "Changes saved" }))).toEqual(touched);
  });

  it.each(["save_sleep_night", "save_workout", "save_whatsapp_summary"])("%s toca a tarefa e o artefato, criados ou so atualizados", (name) => {
    const result = json({ taskId: "t-1", artifactId: "a-1", taskCreated: true, artifactCreated: false });

    expect(touchedBy(name, {}, result)).toEqual([
      { kind: "task", id: "t-1", operation: "create", linkedTo: [{ kind: "artifact", id: "a-1" }] },
      { kind: "artifact", id: "a-1", operation: "update", linkedTo: [{ kind: "task", id: "t-1" }] },
    ]);
  });

  it("as leituras e as ferramentas que nao tocam tarefa nem artefato nao tocam nada", () => {
    expect(touchedBy("list_tasks", {}, "[]")).toEqual([]);
    expect(touchedBy("create_project", { name: "Casa" }, json({ id: "p-1", name: "Casa", created: true }))).toEqual([]);
    expect(touchedBy("create_recurrence", {}, json({ id: "r-1" }))).toEqual([]);
  });

  it("um resultado que nao e o esperado (texto solto, JSON de outra forma, entrada invalida) nao toca nada e nao lanca", () => {
    expect(touchedBy("create_task", {}, "created")).toEqual([]);
    expect(touchedBy("create_task", {}, json({ other: 1 }))).toEqual([]);
    expect(touchedBy("apply_changes", {}, json({ touched: [{ kind: "recurrence", id: "r-1" }, { kind: "task", id: "t-1", operation: "create", linkedTo: [] }] }))).toEqual([
      { kind: "task", id: "t-1", operation: "create", linkedTo: [] },
    ]);
  });
});
