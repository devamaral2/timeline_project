import { describe, expect, test } from "vitest";
import { toolLabel } from "./hermes-tool-labels";

describe("toolLabel", () => {
  test("as ferramentas do MCP da agenda ficam em portugues", () => {
    expect(toolLabel("mcp_braid_create_artifact")).toBe("Criou um artefato");
    expect(toolLabel("mcp_braid_update_task")).toBe("Editou uma tarefa");
    expect(toolLabel("mcp_braid_list_tracked_tasks")).toBe("Listou as tarefas acompanhadas");
  });

  test("o nome com dois sublinhados, que o Hermes atual usa, tem o mesmo rotulo", () => {
    expect(toolLabel("mcp__braid__create_artifact")).toBe("Criou um artefato");
    expect(toolLabel("mcp__braid__update_task")).toBe("Editou uma tarefa");
    expect(toolLabel("mcp__braid__list_tracked_tasks")).toBe("Listou as tarefas acompanhadas");
  });

  test("a ferramenta de outro servidor MCP nao ganha rotulo da agenda", () => {
    expect(toolLabel("mcp__linear__create_task")).toBe("Usou mcp  linear  create task");
    expect(toolLabel("mcp__braid_create_task")).toBe("Usou mcp  braid create task");
  });

  test("as ferramentas conhecidas do Hermes tem rotulo proprio e as demais mostram o nome", () => {
    expect(toolLabel("terminal")).toBe("Executou um comando");
    expect(toolLabel("some_new_tool")).toBe("Usou some new tool");
  });
});
