import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentFileInputError, AgentFileNotFoundError, AgentFilesService } from "@repo/agent-files";
import type { AnyAgentTool } from "@repo/agents";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createAgentFilesCapability } from "./agent-files-capability";

/**
 * A capability `agent-files` sobre uma pasta de verdade: o que o modelo pede (caminho, texto) passa pelas ferramentas e pelo
 * `AgentFilesService`, que confina e guarda o backup. Nada e simulado alem do modelo, que aqui e o teste chamando a ferramenta.
 */
const CAFE = "hermes/skills/cafe/SKILL.md";
const REVISOR = "hermes/agents/revisor.md";
const CAFE_TEXT = "---\nname: cafe\ndescription: Faz o cafe\n---\n# Cafe\nUse a regra do revisor.\n";

let dir: string;
let outside: string;
let service: AgentFilesService;

async function put(path: string, text: string) {
  await mkdir(join(dir, path, ".."), { recursive: true });
  await writeFile(join(dir, path), text);
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "agent-files-cap-"));
  outside = await mkdtemp(join(tmpdir(), "agent-files-cap-out-"));
  await put(CAFE, CAFE_TEXT);
  await put(REVISOR, "---\nname: revisor\ndescription: Revisa tudo\n---\n# Revisor\n");
  service = new AgentFilesService(dir, { pollMs: 0 });
  await service.start();
});
afterEach(async () => {
  service.stop();
  await rm(dir, { recursive: true, force: true });
  await rm(outside, { recursive: true, force: true });
});

function tools(editable: string[] = [CAFE]) {
  const capability = createAgentFilesCapability({ files: service, editable });
  const byName = new Map((capability.tools ?? []).map((tool) => [tool.name, tool as AnyAgentTool]));
  const run = async (name: string, params: Record<string, unknown>) => {
    const tool = byName.get(name);
    if (!tool) throw new Error(`no tool ${name}`);
    const result = await tool.execute(`call-${name}`, params, undefined as never);
    return { text: result.content.map((part) => (part.type === "text" ? part.text : "")).join(""), details: result.details as Record<string, unknown> };
  };
  return { capability, run };
}

describe("a capability expoe so leitura e a edicao do alvo", () => {
  test("tem o nome agent-files e tres ferramentas", () => {
    const { capability } = tools();
    expect(capability.name).toBe("agent-files");
    expect((capability.tools ?? []).map((tool) => tool.name)).toEqual(["list_agent_files", "read_agent_file", "edit_agent_file"]);
  });

  test("lista os arquivos com tipo e descricao e le o texto de qualquer um deles", async () => {
    const { run } = tools();

    const listed = await run("list_agent_files", {});
    expect(listed.text).toContain("- hermes/skills/cafe/SKILL.md (skill): Faz o cafe");
    expect(listed.text).toContain("- hermes/agents/revisor.md (agent): Revisa tudo");
    expect((await run("read_agent_file", { path: REVISOR })).text).toContain("# Revisor");
  });
});

describe("confinamento a pasta AGENT_FILES_DIR", () => {
  test.each([
    ["um caminho com ..", "../../../etc/passwd"],
    ["um .. no meio do caminho", "hermes/skills/cafe/../../../../etc/passwd"],
    ["um caminho absoluto", "/etc/passwd"],
    ["um arquivo que a pasta nao acompanha", "hermes/skills/cafe/notas.txt"],
    ["uma barra invertida", "hermes\\skills\\cafe\\SKILL.md"],
    ["um byte nulo", "hermes/skills/cafe/SKILL.md\0"],
  ])("ler com %s e recusado", async (_what, path) => {
    const { run } = tools([path]);

    await expect(run("read_agent_file", { path })).rejects.toBeInstanceOf(AgentFileNotFoundError);
  });

  test.each([["../../../etc/passwd"], ["/etc/passwd"], ["hermes/skills/nova/SKILL.md"]])("editar %s e recusado, mesmo declarado editavel, e nada e criado", async (path) => {
    const { run } = tools([path]);

    await expect(run("edit_agent_file", { path, text: "x" })).rejects.toThrow();
    expect(await readdir(join(dir, "hermes/skills"))).toEqual(["cafe"]);
  });

  test("o arquivo absoluto de dentro da pasta tambem nao serve: so o caminho relativo acompanhado", async () => {
    const { run } = tools([join(dir, CAFE)]);

    await expect(run("read_agent_file", { path: join(dir, CAFE) })).rejects.toBeInstanceOf(AgentFileNotFoundError);
    await expect(run("edit_agent_file", { path: join(dir, CAFE), text: "x" })).rejects.toThrow();
    expect(await readFile(join(dir, CAFE), "utf8")).toBe(CAFE_TEXT);
  });

  test("um link de skill para fora da pasta nao e lido nem editado", async () => {
    await writeFile(join(outside, "segredo.md"), "# segredo");
    await mkdir(join(dir, "hermes/skills/espiao"), { recursive: true });
    await symlink(join(outside, "segredo.md"), join(dir, "hermes/skills/espiao/SKILL.md"));
    service.stop();
    service = new AgentFilesService(dir, { pollMs: 0 });
    await service.start();
    const espiao = "hermes/skills/espiao/SKILL.md";
    const { run } = tools([espiao]);

    expect((await run("list_agent_files", {})).text).not.toContain("espiao");
    await expect(run("read_agent_file", { path: espiao })).rejects.toBeInstanceOf(AgentFileNotFoundError);
    await expect(run("edit_agent_file", { path: espiao, text: "# invadido" })).rejects.toBeInstanceOf(AgentFileNotFoundError);
    expect(await readFile(join(outside, "segredo.md"), "utf8")).toBe("# segredo");
  });

  test("a pasta do alvo trocada por um link depois da leitura nao deixa a edicao sair da pasta", async () => {
    const { run } = tools();
    await rm(join(dir, "hermes/skills/cafe"), { recursive: true });
    await symlink(outside, join(dir, "hermes/skills/cafe"));

    await expect(run("edit_agent_file", { path: CAFE, text: CAFE_TEXT.replace("Cafe\n", "Cafe!\n") })).rejects.toBeInstanceOf(AgentFileInputError);

    expect(await readdir(outside)).toEqual([]);
  });
});

describe("a edicao: so o alvo, com backup, sem perder o cabecalho", () => {
  test("troca o texto do alvo e guarda o anterior em .backups antes", async () => {
    const { run } = tools();
    const novo = CAFE_TEXT.replace("# Cafe", "# Cafe com leite");

    const result = await run("edit_agent_file", { path: CAFE, text: novo });

    expect(result.details).toMatchObject({ path: CAFE, changed: true });
    expect(await readFile(join(dir, CAFE), "utf8")).toBe(novo);
    const backups = await readdir(join(dir, ".backups", CAFE));
    expect(backups).toHaveLength(1);
    expect(await readFile(join(dir, ".backups", CAFE, backups[0] as string), "utf8")).toBe(CAFE_TEXT);
  });

  test("a mesma edicao de novo nao grava nem guarda outro backup (a retomada nao edita duas vezes)", async () => {
    const { run } = tools();
    const novo = CAFE_TEXT.replace("# Cafe", "# Cafe com leite");
    await run("edit_agent_file", { path: CAFE, text: novo });

    const again = await run("edit_agent_file", { path: CAFE, text: novo });

    expect(again.details).toMatchObject({ changed: false });
    expect(await readdir(join(dir, ".backups", CAFE))).toHaveLength(1);
  });

  test("so o alvo se edita: outro arquivo existente e recusado e fica como estava", async () => {
    const { run } = tools([CAFE]);

    await expect(run("edit_agent_file", { path: REVISOR, text: "---\nname: x\n---\n" })).rejects.toBeInstanceOf(AgentFileInputError);
    expect((await run("read_agent_file", { path: REVISOR })).text).toContain("# Revisor");
  });

  test("um texto que perde o cabecalho --- e recusado e o arquivo nao muda", async () => {
    const { run } = tools();

    await expect(run("edit_agent_file", { path: CAFE, text: "# Cafe sem cabecalho\n" })).rejects.toThrow(/header/);

    expect(await readFile(join(dir, CAFE), "utf8")).toBe(CAFE_TEXT);
    await expect(readdir(join(dir, ".backups"))).rejects.toThrow();
  });

  test("o limite de 256 KB do servico vale para a ferramenta", async () => {
    const { run } = tools();

    await expect(run("edit_agent_file", { path: CAFE, text: `${CAFE_TEXT}${"x".repeat(256 * 1024)}` })).rejects.toThrow(/256 KB/);
  });
});
