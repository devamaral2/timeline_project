import { AGENT_FEATURES, appSkillOf, SKILL_ERROR_MESSAGES, type AvailableSkillsDto, type InstalledSkillDto, type PersonAgentsDto, type ReadableFilesDto, type SkillInstallationDto } from "@repo/contracts";
import { availableSkillsSchema, installedSkillSchema, personAgentsSchema, readableFilesSchema, skillInstallationSchema } from "@repo/contracts/schemas";
import { SqlitePersonSkillStore } from "@repo/domain/persistence";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { as } from "../testing/auth-badges";
import { type ApiTestApp, createApiTestApp } from "../testing/create-api-test-app";
import { fakeSkillRepository } from "../testing/fake-skill-repository";

/** As skills que a pessoa instala (ADR 0097) pela API de verdade, sobre o `app.db` migrado; so o GitHub e de mentira. */

const skill = (name: string, fields = "", body = `Passos de ${name}.`) => `---\nname: ${name}\ndescription: Use para ${name}.\n${fields}---\n\n${body}\n`;
const REPOSITORIES: Record<string, Record<string, string>> = {};
let ctx: SqliteTestContext;
let app: ApiTestApp;

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  app = await createApiTestApp({ API_DATABASE_PATH: ctx.path }, { skillRepository: fakeSkillRepository(REPOSITORIES) });
}, 120_000);

beforeEach(async () => {
  await ctx.reset();
  for (const name of Object.keys(REPOSITORIES)) delete REPOSITORIES[name];
  REPOSITORIES["dono/skills"] = {
    "README.md": "nada",
    "skills/pdf/SKILL.md": skill("pdf"),
    "skills/pdf/references/campos.md": "Os campos.",
    "skills/pdf/interna/SKILL.md": skill("interna", "disable-model-invocation: true\n"),
    "skills/graficos/SKILL.md": skill("graficos"),
    "skills/graficos/scripts/run.py": "print(1)",
    "skills/tdd/SKILL.md": skill("tdd"),
    "skills/quebrada/SKILL.md": "sem cabecalho",
    ".claude/skills/pdf/SKILL.md": skill("pdf"),
  };
});

afterAll(async () => {
  await app?.close();
  await ctx?.stop();
});

async function call(method: string, path: string, body?: unknown, userId = "ana") {
  const response = await fetch(`${app.url}${path}`, {
    method,
    headers: { ...as(userId), ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, json: text ? JSON.parse(text) : undefined };
}
const available = async (source = "dono/skills", userId = "ana") => (await call("GET", `/api/ai/skills/available?source=${encodeURIComponent(source)}`, undefined, userId)) as { status: number; json: AvailableSkillsDto };
const states = async (userId = "ana") => Object.fromEntries((await available("dono/skills", userId)).json.skills.map((entry) => [entry.name, entry.state]));
async function install(path: string, userId = "ana", source = "dono/skills") {
  const { commit } = (await available(source, userId)).json;
  return (await call("POST", "/api/ai/skills", { source, commit, path }, userId)) as { status: number; json: SkillInstallationDto };
}
const agents = async (userId = "ana") => (await call("GET", "/api/ai/agents", undefined, userId)).json as PersonAgentsDto;

describe("a lista de um endereco", () => {
  it("traz as skills validas, uma vez cada, com o que a pessoa precisa saber antes de instalar", async () => {
    const { status, json } = await available("https://github.com/dono/skills");

    expect(status).toBe(200);
    expect(availableSkillsSchema.parse(json)).toEqual(json);
    expect(json.skills.map(({ name, path, state, onlyWhenAsked, needsComputer }) => ({ name, path, state, onlyWhenAsked, needsComputer }))).toEqual([
      { name: "graficos", path: "skills/graficos", state: "new", onlyWhenAsked: false, needsComputer: true },
      { name: "interna", path: "skills/pdf/interna", state: "new", onlyWhenAsked: true, needsComputer: false },
      { name: "pdf", path: "skills/pdf", state: "new", onlyWhenAsked: false, needsComputer: false },
      { name: "tdd", path: "skills/tdd", state: "app", onlyWhenAsked: false, needsComputer: false },
    ]);
    expect(json.skills[0]?.url).toBe(`https://github.com/dono/skills/blob/${json.commit}/skills/graficos/SKILL.md`);
  });

  it("a lista e a instalacao dizem o mesmo sobre precisar do computador", async () => {
    REPOSITORIES["dono/programas"] = {
      // Nada em `scripts/` da para guardar: a skill continua precisando dele.
      "grande/SKILL.md": skill("grande"), "grande/scripts/run.js": "x".repeat(100 * 1024 + 1),
      "avisa/SKILL.md": skill("avisa", "allowed-tools: Bash(git:*)\n"),
      "exige/SKILL.md": skill("exige", "compatibility: Requires Python 3.14\n"),
      // Os programas sao os da skill que mora dentro dela.
      "fora/SKILL.md": skill("fora"), "fora/scripts/dentro/SKILL.md": skill("dentro"), "fora/scripts/dentro/a.md": "a",
    };
    const expected = { avisa: true, dentro: false, exige: true, fora: false, grande: true };

    const { json } = await available("dono/programas");
    expect(Object.fromEntries(json.skills.map((entry) => [entry.name, entry.needsComputer]))).toEqual(expected);
    for (const { name, path } of json.skills) expect((await install(path, "ana", "dono/programas")).json.skill, name).toMatchObject({ name, needsComputer: expected[name as keyof typeof expected] });
  });

  it("de uma pasta, so as dela", async () => {
    const { json } = await available("https://github.com/dono/skills/tree/main/skills/graficos");
    expect(json.skills.map((entry) => entry.path)).toEqual(["skills/graficos"]);
  });

  it("diz por que nao ha o que instalar", async () => {
    REPOSITORIES["dono/vazio"] = { "README.md": "nada" };
    REPOSITORIES["dono/quebrado"] = { "SKILL.md": "sem cabecalho" };
    REPOSITORIES["dono/enorme"] = { "SKILL.md": "x".repeat(100 * 1024 + 1) };
    const cases = [["nada", 400, "skill_source_invalid"], ["dono/nao-existe", 404, "skill_source_not_found"], ["dono/vazio", 404, "skill_none_found"], ["dono/quebrado", 400, "skill_invalid"], ["dono/enorme", 400, "skill_too_large"]] as const;
    for (const [source, status, code] of cases) expect(await available(source), source).toMatchObject({ status, json: { code, error: SKILL_ERROR_MESSAGES[code] } });
  });
});

describe("instalar", () => {
  it("guarda os textos da pasta, sem os da skill que mora dentro dela, e nenhum agente a usa ainda", async () => {
    const { status, json } = await install("skills/pdf");

    expect(status).toBe(201);
    expect(skillInstallationSchema.parse(json)).toEqual(json);
    expect(json).toMatchObject({ skill: { name: "pdf", source: "dono/skills", needsComputer: false }, skippedFiles: 0 });
    const [saved] = await new SqlitePersonSkillStore(ctx.database).read("ana", [json.skill.id]);
    expect(Object.keys(saved?.files ?? {}).sort()).toEqual(["SKILL.md", "references/campos.md"]);
    const listed = await agents();
    expect(personAgentsSchema.parse(listed)).toEqual(listed);
    expect(listed.skills).toEqual([json.skill]);
    expect(listed.agents.flatMap((agent) => agent.skills)).toEqual([]);
    expect(await states()).toMatchObject({ pdf: "installed", graficos: "new" });
  });

  it("so a skill que mudou no repositorio pede atualizacao, e atualizar guarda o id", async () => {
    const first = (await install("skills/pdf")).json.skill;
    await install("skills/graficos");
    REPOSITORIES["dono/skills"]!["skills/pdf/references/campos.md"] = "Outros campos.";

    expect(await states()).toMatchObject({ pdf: "update", graficos: "installed" });
    expect((await install("skills/pdf")).json.skill.id).toBe(first.id);
    const [saved] = await new SqlitePersonSkillStore(ctx.database).read("ana", [first.id]);
    expect(saved?.files["references/campos.md"]).toBe("Outros campos.");
  });

  it("deixa de fora o arquivo de apoio grande demais, e diz quantos", async () => {
    REPOSITORIES["dono/skills"]!["skills/pdf/enorme.md"] = "x".repeat(100 * 1024 + 1);
    expect((await install("skills/pdf")).json.skippedFiles).toBe(1);
  });

  it("recusa o nome de uma skill do app ou ja usado, a pasta sem skill e a que sai do repositorio", async () => {
    REPOSITORIES["outro/skills"] = { "pdf/SKILL.md": skill("pdf", "", "Outro texto.") };
    await install("skills/pdf");

    expect(await install("skills/tdd")).toMatchObject({ status: 409, json: { code: "skill_name_taken" } });
    expect(await install("pdf", "ana", "outro/skills")).toMatchObject({ status: 409, json: { code: "skill_name_taken" } });
    expect(await install("skills")).toMatchObject({ status: 404, json: { code: "skill_none_found" } });
    expect(await install("../x")).toMatchObject({ status: 400, json: { code: "skill_source_invalid" } });
    expect((await call("POST", "/api/ai/skills", { source: "dono/skills", commit: "main", path: "" })).status).toBe(400);
  });
});

describe("usar e remover", () => {
  it("o agente guarda so as que a pessoa tem; a removida some dele e nao volta", async () => {
    const pdf = (await install("skills/pdf")).json.skill;
    const theirs = (await install("skills/graficos", "bia")).json.skill;
    const agent = (await agents()).agents.find((entry) => entry.kind === "receiver");

    const saved = await call("PATCH", `/api/ai/agents/${agent?.id}`, { skills: [pdf.id, theirs.id, "nao-existe"] });
    expect(saved).toMatchObject({ status: 200, json: { skills: [pdf.id] } });

    expect((await call("DELETE", `/api/ai/skills/${pdf.id}`, undefined, "bia")).status).toBe(404);
    expect((await call("DELETE", `/api/ai/skills/${pdf.id}`)).status).toBe(204);
    expect((await call("DELETE", `/api/ai/skills/${pdf.id}`)).status).toBe(404);
    const listed = await agents();
    expect(listed.skills).toEqual([]);
    expect(listed.agents.flatMap((entry) => entry.skills)).toEqual([]);
    expect((await install("skills/pdf")).json.skill.id).not.toBe(pdf.id);
  });
});

describe("criar e editar", () => {
  const text = (changes = {}) => ({ name: "Notas da Versão", description: "Escreve as notas: use quando eu pedir.", instructions: "1. Leia os commits.", ...changes });
  const create = async (changes = {}, userId = "ana") => (await call("POST", "/api/ai/skills/created", text(changes), userId)) as { status: number; json: InstalledSkillDto };
  const edit = (id: string, changes = {}, userId = "ana") => call("PUT", `/api/ai/skills/${id}`, text(changes), userId);
  const mainFile = async (id: string) => ((await call("GET", `/api/ai/skills/${id}/files`)).json as ReadableFilesDto).files;

  it("a criada entra na lista sem repositorio, com o SKILL.md montado, e nenhum agente a usa ainda", async () => {
    const { status, json } = await create();

    expect(status).toBe(201);
    expect(installedSkillSchema.parse(json)).toEqual(json);
    expect(json).toEqual({ id: json.id, name: "notas-da-versao", description: "Escreve as notas: use quando eu pedir.", source: "", url: "", onlyWhenAsked: false, needsComputer: false });
    expect(await mainFile(json.id)).toEqual([
      { path: "SKILL.md", content: '---\nname: "notas-da-versao"\ndescription: "Escreve as notas: use quando eu pedir."\n---\n\n1. Leia os commits.\n' },
    ]);
    const listed = await agents();
    expect(listed.skills).toEqual([json]);
    expect(listed.agents.flatMap((agent) => agent.skills)).toEqual([]);
  });

  it("editar muda o texto e o nome nos agentes que a usam, porque o id fica", async () => {
    const { id } = (await create()).json;
    const agent = (await agents()).agents.find((entry) => entry.kind === "receiver");
    await call("PATCH", `/api/ai/agents/${agent?.id}`, { skills: [id] });

    expect(await edit(id, { name: "resumo", instructions: "Novo texto." })).toMatchObject({ status: 200, json: { id, name: "resumo", source: "" } });
    expect((await mainFile(id))[0]?.content).toContain("Novo texto.");
    expect((await agents()).agents.find((entry) => entry.id === agent?.id)?.skills).toEqual([id]);
  });

  it("so a dona edita, e so a que ela escreveu", async () => {
    const { id } = (await create()).json;
    const pdf = (await install("skills/pdf")).json.skill;

    expect((await edit(id, {}, "bia")).status).toBe(404);
    expect(await edit(pdf.id)).toMatchObject({ status: 409, json: { code: "skill_not_editable" } });
    expect((await mainFile(pdf.id))[0]?.content).toBe(skill("pdf"));
  });

  it("recusa o texto invalido, o nome ja usado e o dado sensivel, sem gravar nada", async () => {
    await install("skills/pdf");
    const refused = [
      [{ name: " " }, 400, "skill_name_required"], [{ name: "nota!" }, 400, "skill_name_invalid"], [{ description: "" }, 400, "skill_description_required"],
      [{ instructions: "\n" }, 400, "skill_instructions_required"], [{ description: "d".repeat(1025) }, 400, "skill_description_too_long"],
      [{ name: "tdd" }, 409, "skill_name_taken"], [{ name: "PDF" }, 409, "skill_name_taken"],
      [{ instructions: `Use a chave sk-ant-api03-${"a1B2".repeat(24)}` }, 400, "sensitive_data"],
    ] as const;
    for (const [changes, status, code] of refused) expect(await create(changes), code).toMatchObject({ status, json: { code } });
    expect((await call("POST", "/api/ai/skills/created", { ...text(), source: "dono/skills" })).status).toBe(400);
    expect((await agents()).skills.map((entry) => entry.name)).toEqual(["pdf"]);
  });

  it("o repositorio que traz uma skill com o nome de uma criada nao toma o lugar dela", async () => {
    const { id } = (await create({ name: "pdf" })).json;
    expect(await install("skills/pdf")).toMatchObject({ status: 409, json: { code: "skill_name_taken" } });
    expect((await mainFile(id))[0]?.content).toContain("Leia os commits.");
  });
});

describe("ler os arquivos", () => {
  const files = async (path: string, userId = "ana") => (await call("GET", path, undefined, userId)) as { status: number; json: ReadableFilesDto };
  const skillFiles = (id: string, userId?: string) => files(`/api/ai/skills/${encodeURIComponent(id)}/files`, userId);

  it("da instalada vem tudo, com o SKILL.md primeiro, e so para a dona", async () => {
    const { id } = (await install("skills/graficos")).json.skill;

    const { status, json } = await skillFiles(id);
    expect(status).toBe(200);
    expect(readableFilesSchema.parse(json)).toEqual(json);
    expect(json.files).toEqual([{ path: "SKILL.md", content: skill("graficos") }, { path: "scripts/run.py", content: "print(1)" }]);
    expect((await skillFiles(id, "bia")).status).toBe(404);
  });

  it("de toda skill do app vem o SKILL.md e os arquivos de apoio", async () => {
    const ids = AGENT_FEATURES.map((feature) => feature.id).filter((id) => appSkillOf(id));
    expect(ids.length).toBeGreaterThan(20);
    for (const id of ids) {
      const { status, json } = await skillFiles(id);
      expect(status, id).toBe(200);
      expect(json.files[0]?.path, id).toBe("SKILL.md");
      expect(json.files[0]?.content, id).toContain(`name: ${appSkillOf(id)}`);
    }
    expect((await skillFiles("skill.diagnosing-bugs")).json.files.map((file) => file.path)).toEqual(["SKILL.md", "scripts/hitl-loop.template.sh"]);
  });

  it("de cada acesso vem o AGENTS.md", async () => {
    for (const role of ["organizador", "researcher", "coder"]) {
      const { status, json } = await files(`/api/ai/roles/${role}/files`);
      expect(status).toBe(200);
      expect(json.files).toEqual([{ path: "AGENTS.md", content: expect.stringContaining(`# Papel: ${role}`) }]);
    }
  });

  it("nada fora da lista chega ao disco", async () => {
    for (const id of ["tdd", "skill.inexistente", "app.read", "../roles/coder", "skill.../../config", "licenses", "toString"]) expect((await skillFiles(id)).status, id).toBe(404);
    for (const role of ["admin", "../skills/tdd", "..", "toString"]) expect((await files(`/api/ai/roles/${encodeURIComponent(role)}/files`)).status, role).toBe(404);
  });
});
