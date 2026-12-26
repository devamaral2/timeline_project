import { mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentFileInputError, AgentFileNotFoundError } from "./errors";
import { AgentFilesService, parseFrontmatterDescription, parseFrontmatterTags } from "./agent-files.service";

let dir: string;
let service: AgentFilesService;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "agent-files-"));
  service = new AgentFilesService(dir, { pollMs: 0, retention: 3 });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(async () => {
  service.stop();
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

const SKILL = "hermes/skills/cafe/SKILL.md";

async function writeSkill(text: string, path = SKILL) {
  await mkdir(join(dir, path, ".."), { recursive: true });
  await writeFile(join(dir, path), text);
}

describe("AgentFilesService (pasta do Hermes)", () => {
  it("creates the folders and registers what is already there", async () => {
    await writeSkill("# cafe");
    await service.start();
    expect((await readdir(join(dir, "hermes"))).sort()).toEqual(["agents", "skills"]);
    expect(service.entries()).toEqual([
      expect.objectContaining({ path: SKILL, kind: "skill", missing: false }),
    ]);
    expect(service.read(SKILL).text).toBe("# cafe");
  });

  it("registers a new file, backs up an edit and flags a removal", async () => {
    await service.start();
    await writeSkill("# v1");
    await service.reload();
    expect(service.entries().map((entry) => entry.path)).toEqual([SKILL]);
    await writeSkill("# v2");
    await service.reload();
    const [backup] = await service.listBackups(SKILL);
    if (!backup) throw new Error("a recarga não guardou um backup");
    expect(await readFile(join(dir, ".backups", SKILL, backup.id), "utf8")).toBe("# v1");
    await rm(join(dir, SKILL));
    await service.reload();
    expect(service.entries()[0]?.missing).toBe(true);
    expect(service.read(SKILL).text).toBe("# v2");
  });

  it("restores a backup, also after the file was removed, and keeps the replaced text as a backup", async () => {
    await service.start();
    await writeSkill("# v1");
    await service.reload();
    await writeSkill("# v2");
    await service.reload();
    const [first] = await service.listBackups(SKILL);
    if (!first) throw new Error("não há backup para restaurar");
    await service.restoreBackup(SKILL, first.id);
    expect(await readFile(join(dir, SKILL), "utf8")).toBe("# v1");
    expect((await service.listBackups(SKILL)).length).toBe(2);
    await rm(join(dir, SKILL));
    await service.reload();
    await service.restoreBackup(SKILL, first.id);
    expect(await readFile(join(dir, SKILL), "utf8")).toBe("# v1");
    expect(service.entries()[0]?.missing).toBe(false);
  });

  it("keeps only the newest backups per file", async () => {
    await service.start();
    for (let i = 0; i < 6; i += 1) {
      await writeSkill(`# v${i}`);
      await service.reload();
      await new Promise((resolve) => setTimeout(resolve, 3));
    }
    expect(await service.listBackups(SKILL)).toHaveLength(3);
  });

  it("classifies agents, ignores non-markdown files and notifies listeners", async () => {
    await service.start();
    const seen = vi.fn();
    service.onReconciled(seen);
    await writeSkill("# revisor", "hermes/agents/revisor.md");
    await writeSkill("x", "hermes/skills/cafe/run.sh");
    await service.reload();
    expect(service.entries()).toEqual([expect.objectContaining({ path: "hermes/agents/revisor.md", kind: "agent" })]);
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it("tracks only SKILL.md in the skills folder and skips Hermes' own state", async () => {
    await service.start();
    await writeSkill("# cafe", "hermes/skills/web/cafe/SKILL.md");
    await writeSkill("# apoio", "hermes/skills/web/cafe/references/apoio.md");
    await writeSkill("# categoria", "hermes/skills/web/DESCRIPTION.md");
    await writeSkill("# oculto", "hermes/skills/.locks/SKILL.md");
    await service.reload();
    expect(service.entries().map((entry) => entry.path)).toEqual(["hermes/skills/web/cafe/SKILL.md"]);
  });

  it("rejects paths it does not track", async () => {
    await service.start();
    expect(() => service.read("../etc/passwd")).toThrow(AgentFileNotFoundError);
    await expect(service.listBackups("../../etc")).rejects.toBeInstanceOf(AgentFileNotFoundError);
    await writeSkill("# v1");
    await service.reload();
    await expect(service.restoreBackup(SKILL, "../../x.bak")).rejects.toBeInstanceOf(AgentFileNotFoundError);
  });
});

describe("parseFrontmatterTags", () => {
  it("reads tags from metadata, inline lists, block lists and plain text", () => {
    expect(parseFrontmatterTags("---\nname: x\nmetadata:\n  hermes:\n    tags: [DevOps, \"release\"]\n---\n# x")).toEqual(["devops", "release"]);
    expect(parseFrontmatterTags("---\ntags:\n  - a\n  - b # extra\nname: x\n---\n")).toEqual(["a", "b"]);
    expect(parseFrontmatterTags("---\ntags: a, b, a\n---\n")).toEqual(["a", "b"]);
  });

  it("returns nothing without a header or tags", () => {
    expect(parseFrontmatterTags("# so texto\ntags: x")).toEqual([]);
    expect(parseFrontmatterTags("---\nname: x\n---\n")).toEqual([]);
  });
});

describe("parseFrontmatterDescription", () => {
  it("reads a one-line, quoted and block description", () => {
    expect(parseFrontmatterDescription("---\nname: x\ndescription: Publica a versao\n---\n")).toBe("Publica a versao");
    expect(parseFrontmatterDescription("---\ndescription: \"Com aspas\"\n---\n")).toBe("Com aspas");
    expect(parseFrontmatterDescription("---\ndescription: >-\n  primeira linha\n  segunda linha\nname: x\n---\n")).toBe("primeira linha segunda linha");
  });

  it("returns an empty text without a header or description", () => {
    expect(parseFrontmatterDescription("# so texto")).toBe("");
    expect(parseFrontmatterDescription("---\nname: x\n---\n")).toBe("");
  });
  describe("write", () => {
    it("replaces the text, keeps a backup and tells the listeners", async () => {
      await writeSkill("# v1");
      await service.start();
      const heard = vi.fn();
      service.onReconciled(heard);
      const entries = await service.write(SKILL, "# v2");
      expect(await readFile(join(dir, SKILL), "utf8")).toBe("# v2");
      expect(service.read(SKILL).text).toBe("# v2");
      expect(entries[0]?.hash).not.toBe("");
      expect(heard).toHaveBeenCalledTimes(1);
      const backups = await service.listBackups(SKILL);
      expect(backups).toHaveLength(1);
      const [backup] = backups;
      if (!backup) throw new Error("a recarga não guardou um backup");
      expect(await readFile(join(dir, ".backups", SKILL, backup.id), "utf8")).toBe("# v1");
    });

    it("does nothing when the text is the same", async () => {
      await writeSkill("# v1");
      await service.start();
      await service.write(SKILL, "# v1");
      expect(await service.listBackups(SKILL)).toHaveLength(0);
    });

    it("refuses unknown paths, paths outside the folder and files over the limit", async () => {
      await writeSkill("# v1");
      await service.start();
      await expect(service.write("hermes/skills/nova/SKILL.md", "x")).rejects.toBeInstanceOf(AgentFileNotFoundError);
      await expect(service.write("../../etc/passwd", "x")).rejects.toBeInstanceOf(AgentFileNotFoundError);
      await expect(service.write(SKILL, "x".repeat(256 * 1024 + 1))).rejects.toThrow(/256 KB/);
      expect(service.read(SKILL).text).toBe("# v1");
    });
  });
});

/** O que e de fora da pasta nunca e lido nem gravado, por mais que o caminho ou um link tente (ADR 0005: a pasta e a fronteira). */
describe("confinement to the folder", () => {
  let outside: string;

  beforeEach(async () => {
    outside = await mkdtemp(join(tmpdir(), "agent-files-outside-"));
  });
  afterEach(async () => {
    await rm(outside, { recursive: true, force: true });
  });

  it.each([
    ["a traversal", "../etc/passwd"],
    ["a traversal inside a tracked-looking path", "hermes/skills/cafe/../../../../etc/passwd"],
    ["an absolute path", "/etc/passwd"],
    ["an absolute path that points at a real file of the folder", "ABSOLUTE"],
    ["a backslash path", "hermes\\skills\\cafe\\SKILL.md"],
    ["a NUL byte", "hermes/skills/cafe/SKILL.md\0.md"],
  ])("refuses to read or write %s", async (_what, given) => {
    await writeSkill("# v1");
    await service.start();
    const path = given === "ABSOLUTE" ? join(dir, SKILL) : given;

    expect(() => service.read(path)).toThrow(AgentFileNotFoundError);
    await expect(service.write(path, "x")).rejects.toThrow(AgentFileNotFoundError);
    await expect(service.listBackups(path)).rejects.toThrow(AgentFileNotFoundError);
    expect(service.read(SKILL).text).toBe("# v1");
  });

  it("does not follow a symlinked skill file to a file outside the folder", async () => {
    await writeFile(join(outside, "secret.md"), "# segredo");
    await mkdir(join(dir, "hermes/skills/espiao"), { recursive: true });
    await symlink(join(outside, "secret.md"), join(dir, "hermes/skills/espiao/SKILL.md"));
    await writeSkill("# cafe");

    await service.start();

    expect(service.entries().map((entry) => entry.path)).toEqual([SKILL]);
    expect(() => service.read("hermes/skills/espiao/SKILL.md")).toThrow(AgentFileNotFoundError);
  });

  it("does not walk into a symlinked directory", async () => {
    await mkdir(join(outside, "viajante"), { recursive: true });
    await writeFile(join(outside, "viajante/SKILL.md"), "# fora");
    await mkdir(join(dir, "hermes/skills"), { recursive: true });
    await symlink(outside, join(dir, "hermes/skills/atalho"));

    await service.start();

    expect(service.entries()).toEqual([]);
  });

  it("refuses to write when the folder of a tracked file was swapped for a symlink after the scan", async () => {
    await writeSkill("# v1");
    await service.start();
    await mkdir(join(outside, "cafe"), { recursive: true });
    await rename(join(dir, "hermes/skills/cafe"), join(outside, "cafe-original"));
    await symlink(join(outside, "cafe"), join(dir, "hermes/skills/cafe"));

    await expect(service.write(SKILL, "# invadido")).rejects.toBeInstanceOf(AgentFileInputError);

    expect(await readdir(join(outside, "cafe"))).toEqual([]);
  });

  it("refuses to write through a tracked file that became a symlink after the scan", async () => {
    await writeSkill("# v1");
    await service.start();
    await writeFile(join(outside, "alvo.md"), "# intocado");
    await rm(join(dir, SKILL));
    await symlink(join(outside, "alvo.md"), join(dir, SKILL));

    await expect(service.write(SKILL, "# invadido")).rejects.toBeInstanceOf(AgentFileInputError);

    expect(await readFile(join(outside, "alvo.md"), "utf8")).toBe("# intocado");
  });

  it("refuses to keep backups through a symlinked backups folder", async () => {
    await writeSkill("# v1");
    await service.start();
    await symlink(outside, join(dir, ".backups"));

    await expect(service.write(SKILL, "# v2")).rejects.toBeInstanceOf(AgentFileInputError);

    expect(await readdir(outside)).toEqual([]);
    expect(await readFile(join(dir, SKILL), "utf8")).toBe("# v1");
  });

  it("works when the folder itself is reached through a symlink (a mounted volume)", async () => {
    await writeFile(join(outside, "x"), "");
    const real = await mkdtemp(join(tmpdir(), "agent-files-real-"));
    const link = join(tmpdir(), `agent-files-link-${process.pid}`);
    await symlink(real, link);
    try {
      await mkdir(join(real, "hermes/skills/cafe"), { recursive: true });
      await writeFile(join(real, SKILL), "# v1");
      const mounted = new AgentFilesService(link, { pollMs: 0 });
      await mounted.start();

      await mounted.write(SKILL, "# v2");

      expect(await readFile(join(real, SKILL), "utf8")).toBe("# v2");
      expect(await mounted.listBackups(SKILL)).toHaveLength(1);
    } finally {
      await rm(link, { force: true });
      await rm(real, { recursive: true, force: true });
    }
  });
});

describe("a pasta some", () => {
  it("a leitura marca os arquivos como sumidos em vez de falhar, e o texto continua guardado", async () => {
    await writeSkill("# v1");
    await service.start();
    await rm(dir, { recursive: true, force: true });

    await service.reload();

    expect(service.entries()).toEqual([expect.objectContaining({ path: SKILL, missing: true })]);
    expect(service.read(SKILL).text).toBe("# v1");
  });
});

describe("backup before write", () => {
  it("keeps one backup when the same change is applied by a second process that scans after the first wrote", async () => {
    await writeSkill("# v1");
    await service.start();
    await service.write(SKILL, "# v2");
    // A API (outro processo) le a pasta depois da gravacao do worker: o texto anterior ja esta guardado e nao se duplica.
    const other = new AgentFilesService(dir, { pollMs: 0, retention: 3 });
    await other.start();
    await writeFile(join(dir, SKILL), "# v3");
    await other.reload();
    await writeFile(join(dir, SKILL), "# v2");
    await other.reload();

    const texts = await Promise.all((await other.listBackups(SKILL)).map((backup) => readFile(join(dir, ".backups", SKILL, backup.id), "utf8")));
    expect(texts.sort()).toEqual(["# v1", "# v2", "# v3"]);
  });

  it("does not store the same text twice in a row", async () => {
    await writeSkill("# v1");
    await service.start();
    // O servico do worker gravou v2 (backup de v1); o da API, que ainda tem v1 na memoria, le v2 da pasta e quer guardar v1 de novo.
    const stale = new AgentFilesService(dir, { pollMs: 0 });
    await stale.start();
    await service.write(SKILL, "# v2");
    await stale.reload();

    const backups = await stale.listBackups(SKILL);
    expect(backups).toHaveLength(1);
  });
});


describe("a mesma pasta em dois processos (a API e o worker, cada um no proprio container)", () => {
  it("grava o mesmo arquivo ao mesmo tempo sem um tirar o temporario do outro", async () => {
    // Dois containers tem cada um o seu espaco de PIDs: os dois processos podem ter o mesmo numero, como estas duas instancias.
    await writeSkill("# v0");
    const other = new AgentFilesService(dir, { pollMs: 0, retention: 3 });
    await service.start();
    await other.start();

    for (let round = 1; round <= 10; round += 1) {
      await Promise.all([service.write(SKILL, `# api ${round}`), other.write(SKILL, `# worker ${round}`)]);
    }

    other.stop();
    expect(await readFile(join(dir, SKILL), "utf8")).toMatch(/^# (api|worker) 10$/);
    expect(await readdir(join(dir, SKILL, ".."))).toEqual(["SKILL.md"]);
  });
});
