import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCli } from "./cli";
import { describeEntry } from "./sync";

let repo: string;

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "skills-sync-"));
});

afterEach(() => {
  rmSync(repo, { recursive: true, force: true });
});

type Result = { code: number; stdout: string; stderr: string };

async function skills(...argv: string[]): Promise<Result> {
  const output: Result = { code: 0, stdout: "", stderr: "" };
  output.code = await runCli(argv, {
    cwd: repo,
    stdout: (text) => {
      output.stdout += text;
    },
    stderr: (text) => {
      output.stderr += text;
    },
  });
  return output;
}

function definition(name: string, description = `Descrição de ${name}.`): string {
  return `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`;
}

function writeSkill(
  name: string,
  options: { skillMarkdown?: string; metadata?: boolean; directory?: string } = {},
): void {
  const directory = join(repo, options.directory ?? ".agents/skills", name);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "SKILL.md"), options.skillMarkdown ?? definition(name));
  if (options.metadata !== false) {
    mkdirSync(join(directory, "agents"), { recursive: true });
    writeFileSync(
      join(directory, "agents", "openai.yaml"),
      `interface:\n  display_name: "${name}"\n  short_description: "Skill ${name} do repositório"\n  default_prompt: "Use $${name} para a tarefa"\n`,
    );
  }
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(join(repo, path, ".."), { recursive: true });
  writeFileSync(join(repo, path), `${JSON.stringify(value, null, 2)}\n`);
}

/** Desliga skills para o Claude sem passar pelo CLI: o contrato é só um arquivo. */
function contract(assignments: Record<string, Record<string, boolean>>): void {
  writeJson(".agents/skills.distribution.json", {
    version: 1,
    defaults: { claude: true, codex: true, pi: true },
    assignments,
  });
}

const claudeSkills = () => join(repo, ".claude", "skills");
const entry = (name: string) => join(claudeSkills(), name);
const manifestPath = () => join(claudeSkills(), ".skills-sync.json");

interface Manifest {
  version: number;
  $comment: string;
  provider: string;
  links: Record<string, string>;
}

function manifest(): Manifest {
  return JSON.parse(readFileSync(manifestPath(), "utf8")) as Manifest;
}

/**
 * O que existe em `.claude/skills` aos olhos de um provider: destino de cada link, ou o
 * tipo da entrada. O manifesto (arquivo com ponto na frente) fica de fora.
 */
function onDisk(): Record<string, string> {
  if (!lstatSync(claudeSkills(), { throwIfNoEntry: false })) {
    return {};
  }
  const entries: Record<string, string> = {};
  for (const name of readdirSync(claudeSkills()).sort()) {
    if (name.startsWith(".")) {
      continue;
    }
    const path = entry(name);
    const stats = lstatSync(path);
    entries[name] = stats.isSymbolicLink()
      ? `link -> ${readlinkSync(path)}`
      : stats.isDirectory()
        ? "diretório"
        : "arquivo";
  }
  return entries;
}

describe("skills sync", () => {
  it("creates a relative link for each declared skill and records it in the manifest", async () => {
    writeSkill("alfa");
    writeSkill("beta");

    const result = await skills("sync");

    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain(".claude/skills");
    expect(result.stdout).toContain("2 criados");
    expect(onDisk()).toEqual({
      alfa: "link -> ../../.agents/skills/alfa",
      beta: "link -> ../../.agents/skills/beta",
    });
    expect(lstatSync(manifestPath()).isFile()).toBe(true);
    expect(manifest()).toEqual({
      version: 1,
      $comment: expect.any(String),
      provider: "claude",
      links: {
        alfa: "../../.agents/skills/alfa",
        beta: "../../.agents/skills/beta",
      },
    });
  });

  it("does not change anything on a second run", async () => {
    writeSkill("alfa");
    writeSkill("beta");
    await skills("sync");
    const diskBefore = onDisk();
    const manifestBefore = readFileSync(manifestPath(), "utf8");

    const result = await skills("sync");

    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("0 criados");
    expect(result.stdout).toContain("2 inalterados");
    expect(onDisk()).toEqual(diskBefore);
    expect(readFileSync(manifestPath(), "utf8")).toBe(manifestBefore);
  });
});

describe("skills sync: o que a distribuição declara", () => {
  it("links only the skills the distribution enables for claude", async () => {
    writeSkill("alfa");
    writeSkill("beta");
    contract({ beta: { claude: false } });

    const result = await skills("sync");

    expect(result.code).toBe(0);
    expect(onDisk()).toEqual({ alfa: "link -> ../../.agents/skills/alfa" });
    expect(manifest().links).toEqual({ alfa: "../../.agents/skills/alfa" });
  });

  it("removes the link it created when the skill leaves the declared set", async () => {
    writeSkill("alfa");
    writeSkill("beta");
    await skills("sync");
    contract({ beta: { claude: false } });

    const result = await skills("sync");

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("1 removido");
    expect(onDisk()).toEqual({ alfa: "link -> ../../.agents/skills/alfa" });
    expect(manifest().links).toEqual({ alfa: "../../.agents/skills/alfa" });
  });

  it("forgets a recorded link that is already gone from the disk", async () => {
    writeSkill("alfa");
    await skills("sync");
    rmSync(entry("alfa"));
    await skills("sync");
    const manifestBefore = readFileSync(manifestPath(), "utf8");

    const result = await skills("sync");

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("0 removidos");
    expect(readFileSync(manifestPath(), "utf8")).toBe(manifestBefore);
  });
});

describe("skills sync: o que ele não criou", () => {
  function linkSomewhere(name: string, target: string): void {
    mkdirSync(claudeSkills(), { recursive: true });
    symlinkSync(target, entry(name), "dir");
  }

  it("preserves and reports a link it did not create", async () => {
    writeSkill("alfa");
    linkSomewhere("fantasma", "../../.agents/skills/alfa");

    const result = await skills("sync");

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("preservado");
    expect(result.stdout).toContain("fantasma");
    expect(readlinkSync(entry("fantasma"))).toBe("../../.agents/skills/alfa");
    expect(Object.keys(manifest().links)).toEqual(["alfa"]);

    const second = await skills("sync");

    expect(second.code).toBe(0);
    expect(second.stdout).toContain("preservado");
    expect(readlinkSync(entry("fantasma"))).toBe("../../.agents/skills/alfa");
  });

  it("preserves and reports an unknown directory and an unknown file", async () => {
    writeSkill("alfa");
    writeSkill("manual", { directory: ".claude/skills" });
    mkdirSync(claudeSkills(), { recursive: true });
    writeFileSync(entry("notas.txt"), "anotações de alguém\n");

    const result = await skills("sync");

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("manual");
    expect(result.stdout).toContain("diretório");
    expect(result.stdout).toContain("notas.txt");
    expect(result.stdout).toContain("arquivo");
    expect(readdirSync(claudeSkills()).sort()).toEqual([
      ".skills-sync.json",
      "alfa",
      "manual",
      "notas.txt",
    ]);
  });

  it("reports a conflict instead of replacing what occupies a declared skill", async () => {
    writeSkill("alfa");
    writeSkill("beta");
    writeSkill("alfa", { directory: ".claude/skills" });

    const result = await skills("sync");

    expect(result.code).toBe(1);
    expect(result.stdout).toContain("conflito");
    expect(result.stdout).toContain("alfa");
    expect(lstatSync(entry("alfa")).isDirectory()).toBe(true);
    expect(readFileSync(join(entry("alfa"), "SKILL.md"), "utf8")).toContain("name: alfa");
    expect(Object.keys(manifest().links)).toEqual(["beta"]);
  });

  it("reports a conflict when someone repointed a link it created", async () => {
    writeSkill("alfa");
    writeSkill("beta");
    await skills("sync");
    rmSync(entry("alfa"));
    linkSomewhere("alfa", "../../.agents/skills/beta");

    const result = await skills("sync");

    expect(result.code).toBe(1);
    expect(result.stdout).toContain("conflito");
    expect(result.stdout).toContain("foi trocado");
    expect(readlinkSync(entry("alfa"))).toBe("../../.agents/skills/beta");
    expect(Object.keys(manifest().links)).toEqual(["beta"]);
  });

  it("preserves a repointed link when the skill is no longer declared", async () => {
    writeSkill("alfa");
    await skills("sync");
    rmSync(entry("alfa"));
    linkSomewhere("alfa", "../../.agents/skills/beta");
    contract({ alfa: { claude: false } });

    const result = await skills("sync");

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("preservado");
    expect(readlinkSync(entry("alfa"))).toBe("../../.agents/skills/beta");
    expect(manifest().links).toEqual({});
  });
});

describe("skills sync: guardas", () => {
  it("refuses to work when .claude/skills is a symbolic link", async () => {
    writeSkill("alfa");
    mkdirSync(join(repo, "fora", "skills"), { recursive: true });
    mkdirSync(join(repo, ".claude"), { recursive: true });
    symlinkSync(join(repo, "fora", "skills"), claudeSkills(), "dir");

    const result = await skills("sync");

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(".claude/skills");
    expect(result.stderr).toContain("link");
    expect(readdirSync(join(repo, "fora", "skills"))).toEqual([]);
  });

  it("refuses to work when .claude/skills is a file", async () => {
    writeSkill("alfa");
    mkdirSync(join(repo, ".claude"), { recursive: true });
    writeFileSync(claudeSkills(), "não sou um diretório\n");

    const result = await skills("sync");

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("arquivo");
    expect(readFileSync(claudeSkills(), "utf8")).toBe("não sou um diretório\n");
  });

  it("refuses a manifest it cannot parse, without removing anything", async () => {
    writeSkill("alfa");
    writeSkill("beta");
    await skills("sync");
    writeFileSync(manifestPath(), "{ isso não é json\n");

    const result = await skills("sync");

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(".skills-sync.json");
    expect(result.stderr).toContain("apague .claude/skills");
    expect(Object.keys(onDisk()).sort()).toEqual(["alfa", "beta"]);
    expect(readFileSync(manifestPath(), "utf8")).toBe("{ isso não é json\n");
  });

  it("refuses a manifest from another version", async () => {
    writeSkill("alfa");
    await skills("sync");
    writeJson(".claude/skills/.skills-sync.json", { version: 2, links: {} });

    const result = await skills("sync");

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("versão 2");
    expect(readlinkSync(entry("alfa"))).toBe("../../.agents/skills/alfa");
  });
});

describe("skills sync: simulação e contrato", () => {
  it("writes nothing with --dry-run and lists what it would do", async () => {
    writeSkill("alfa");
    writeSkill("beta");

    const result = await skills("sync", "--dry-run");

    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("simulação, nada foi escrito");
    expect(result.stdout).toContain("2 criariam");
    expect(result.stdout).toContain("criaria");
    expect(result.stdout).toContain("-> ../../.agents/skills/alfa");
    expect(lstatSync(claudeSkills(), { throwIfNoEntry: false })).toBeUndefined();
  });

  it("previews removals with --dry-run without touching the links", async () => {
    writeSkill("alfa");
    await skills("sync");
    const manifestBefore = readFileSync(manifestPath(), "utf8");
    contract({ alfa: { claude: false } });

    const result = await skills("sync", "--dry-run");

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("1 removeria");
    expect(readlinkSync(entry("alfa"))).toBe("../../.agents/skills/alfa");
    expect(readFileSync(manifestPath(), "utf8")).toBe(manifestBefore);
  });

  it("prints the run as JSON with the stable contract", async () => {
    writeSkill("alfa");
    writeSkill("beta");

    const result = await skills("sync", "--json");

    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      version: 2,
      dryRun: false,
      claude: {
        provider: "claude",
        directory: ".claude/skills",
        manifest: ".claude/skills/.skills-sync.json",
        created: ["alfa", "beta"],
        removed: [],
        unchanged: [],
        preserved: [],
        conflicts: [],
        changed: true,
      },
      pi: {
        provider: "pi",
        settings: ".pi/settings.json",
        added: [],
        removed: [],
        unchanged: [],
        preserved: [],
        conflicts: [],
        notes: ["não há .pi/settings.json e nenhuma skill desligada para o pi: o arquivo não foi criado."],
        changed: false,
      },
    });
  });

  it("rejects unknown arguments", async () => {
    writeSkill("alfa");

    const result = await skills("sync", "--force");

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Argumento desconhecido: --force");
    expect(result.stderr).toContain("pnpm skills sync [--dry-run] [--json]");
    expect(lstatSync(claudeSkills(), { throwIfNoEntry: false })).toBeUndefined();
  });

  it("does nothing when no skill is declared", async () => {
    mkdirSync(join(repo, ".agents", "skills"), { recursive: true });

    const result = await skills("sync");

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("0 criados");
    expect(lstatSync(claudeSkills(), { throwIfNoEntry: false })).toBeUndefined();
  });

  it("leaves the claude context with nothing out of sync", async () => {
    writeSkill("alfa");
    writeSkill("beta", { metadata: false });
    writeSkill("gama");
    contract({ gama: { claude: false } });

    const synced = await skills("sync");
    const context = await skills("context", "--provider", "claude", "--json");

    expect(synced.code).toBe(0);
    expect(context.code).toBe(0);
    const claude = JSON.parse(context.stdout).providers[0];
    expect(claude.visible.map((skill: { name: string }) => skill.name)).toEqual(["alfa"]);
    expect(claude.hidden.map((skill: { name: string }) => skill.name)).toEqual(["beta", "gama"]);
    const codes = [...claude.visible, ...claude.hidden].flatMap(
      (skill: { reasons: { code: string }[] }) => skill.reasons.map((reason) => reason.code),
    );
    expect(codes).not.toContain("fora-de-sincronia");
  });
});

describe("describeEntry", () => {
  it("diz o tipo da entrada, que é o que quem decide usa — nunca a mensagem localizada", () => {
    mkdirSync(join(repo, "diretorio"), { recursive: true });
    writeFileSync(join(repo, "arquivo"), "x\n");
    symlinkSync("arquivo", join(repo, "link"));

    expect(describeEntry(join(repo, "ausente"))).toEqual({ kind: "absent" });
    expect(describeEntry(join(repo, "link"))).toEqual({ kind: "link", target: "arquivo" });
    expect(describeEntry(join(repo, "diretorio"))).toEqual({
      kind: "other",
      type: "directory",
      detail: "diretório",
    });
    expect(describeEntry(join(repo, "arquivo"))).toEqual({
      kind: "other",
      type: "file",
      detail: "arquivo",
    });
  });
});
