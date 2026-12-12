import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { describeEntry } from "./sync";
import { createSandbox, type Sandbox } from "./testing/sandbox";

let sandbox: Sandbox;

beforeEach(() => {
  sandbox = createSandbox("sync");
});

afterEach(() => {
  sandbox.remove();
});

const claudeSkills = () => join(sandbox.root, ".claude", "skills");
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
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("beta");

    const result = await sandbox.cli("sync");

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
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("beta");
    await sandbox.cli("sync");
    const diskBefore = onDisk();
    const manifestBefore = readFileSync(manifestPath(), "utf8");

    const result = await sandbox.cli("sync");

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
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("beta");
    sandbox.writeContract({ beta: { claude: false } });

    const result = await sandbox.cli("sync");

    expect(result.code).toBe(0);
    expect(onDisk()).toEqual({ alfa: "link -> ../../.agents/skills/alfa" });
    expect(manifest().links).toEqual({ alfa: "../../.agents/skills/alfa" });
  });

  it("removes the link it created when the skill leaves the declared set", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("beta");
    await sandbox.cli("sync");
    sandbox.writeContract({ beta: { claude: false } });

    const result = await sandbox.cli("sync");

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("1 removido");
    expect(onDisk()).toEqual({ alfa: "link -> ../../.agents/skills/alfa" });
    expect(manifest().links).toEqual({ alfa: "../../.agents/skills/alfa" });
  });

  it("forgets a recorded link that is already gone from the disk", async () => {
    sandbox.writeSkill("alfa");
    await sandbox.cli("sync");
    rmSync(entry("alfa"));
    await sandbox.cli("sync");
    const manifestBefore = readFileSync(manifestPath(), "utf8");

    const result = await sandbox.cli("sync");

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
    sandbox.writeSkill("alfa");
    linkSomewhere("fantasma", "../../.agents/skills/alfa");

    const result = await sandbox.cli("sync");

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("preservado");
    expect(result.stdout).toContain("fantasma");
    expect(readlinkSync(entry("fantasma"))).toBe("../../.agents/skills/alfa");
    expect(Object.keys(manifest().links)).toEqual(["alfa"]);

    const second = await sandbox.cli("sync");

    expect(second.code).toBe(0);
    expect(second.stdout).toContain("preservado");
    expect(readlinkSync(entry("fantasma"))).toBe("../../.agents/skills/alfa");
  });

  it("preserves and reports an unknown directory and an unknown file", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("manual", { directory: ".claude/skills" });
    mkdirSync(claudeSkills(), { recursive: true });
    writeFileSync(entry("notas.txt"), "anotações de alguém\n");

    const result = await sandbox.cli("sync");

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
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("beta");
    sandbox.writeSkill("alfa", { directory: ".claude/skills" });

    const result = await sandbox.cli("sync");

    expect(result.code).toBe(1);
    expect(result.stdout).toContain("conflito");
    expect(result.stdout).toContain("alfa");
    expect(lstatSync(entry("alfa")).isDirectory()).toBe(true);
    expect(readFileSync(join(entry("alfa"), "SKILL.md"), "utf8")).toContain("name: alfa");
    // Nada é escrito quando há conflito: nem o link de `beta`, nem o manifesto.
    expect(lstatSync(entry("beta"), { throwIfNoEntry: false })).toBeUndefined();
    expect(lstatSync(manifestPath(), { throwIfNoEntry: false })).toBeUndefined();
  });

  it("reports a conflict when someone repointed a link it created", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("beta");
    await sandbox.cli("sync");
    rmSync(entry("alfa"));
    linkSomewhere("alfa", "../../.agents/skills/beta");

    const result = await sandbox.cli("sync");

    expect(result.code).toBe(1);
    expect(result.stdout).toContain("conflito");
    expect(result.stdout).toContain("foi trocado");
    expect(readlinkSync(entry("alfa"))).toBe("../../.agents/skills/beta");
    expect(Object.keys(manifest().links).sort()).toEqual(["alfa", "beta"]);
  });

  it("preserves a repointed link when the skill is no longer declared", async () => {
    sandbox.writeSkill("alfa");
    await sandbox.cli("sync");
    rmSync(entry("alfa"));
    linkSomewhere("alfa", "../../.agents/skills/beta");
    sandbox.writeContract({ alfa: { claude: false } });

    const result = await sandbox.cli("sync");

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("preservado");
    expect(readlinkSync(entry("alfa"))).toBe("../../.agents/skills/beta");
    expect(manifest().links).toEqual({});
  });
});

describe("skills sync: guardas", () => {
  it("refuses to work when .claude/skills is a symbolic link", async () => {
    sandbox.writeSkill("alfa");
    mkdirSync(join(sandbox.root, "fora", "skills"), { recursive: true });
    mkdirSync(join(sandbox.root, ".claude"), { recursive: true });
    symlinkSync(join(sandbox.root, "fora", "skills"), claudeSkills(), "dir");

    const result = await sandbox.cli("sync");

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(".claude/skills");
    expect(result.stderr).toContain("link");
    expect(readdirSync(join(sandbox.root, "fora", "skills"))).toEqual([]);
  });

  it("refuses to work when .claude/skills is a file", async () => {
    sandbox.writeSkill("alfa");
    mkdirSync(join(sandbox.root, ".claude"), { recursive: true });
    writeFileSync(claudeSkills(), "não sou um diretório\n");

    const result = await sandbox.cli("sync");

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("arquivo");
    expect(readFileSync(claudeSkills(), "utf8")).toBe("não sou um diretório\n");
  });

  it("refuses a manifest it cannot parse, without removing anything", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("beta");
    await sandbox.cli("sync");
    writeFileSync(manifestPath(), "{ isso não é json\n");

    const result = await sandbox.cli("sync");

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(".skills-sync.json");
    expect(result.stderr).toContain("apague .claude/skills");
    expect(Object.keys(onDisk()).sort()).toEqual(["alfa", "beta"]);
    expect(readFileSync(manifestPath(), "utf8")).toBe("{ isso não é json\n");
  });

  it("refuses a manifest from another version", async () => {
    sandbox.writeSkill("alfa");
    await sandbox.cli("sync");
    sandbox.writeJson(".claude/skills/.skills-sync.json", { version: 2, links: {} });

    const result = await sandbox.cli("sync");

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("versão 2");
    expect(readlinkSync(entry("alfa"))).toBe("../../.agents/skills/alfa");
  });
});

describe("skills sync: escrita atômica entre providers e manifesto", () => {
  it("writes nothing in either provider when a Claude conflict blocks the run", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("beta");
    sandbox.writeSkill("beta", { directory: ".claude/skills" });
    sandbox.writeContract({ alfa: { pi: false } });

    const result = await sandbox.cli("sync");

    expect(result.code).toBe(1);
    expect(result.stdout).toContain("conflito");
    expect(result.stdout).toContain("nada foi escrito: há conflitos");
    expect(result.stdout).toContain("criaria");
    expect(lstatSync(entry("alfa"), { throwIfNoEntry: false })).toBeUndefined();
    expect(lstatSync(manifestPath(), { throwIfNoEntry: false })).toBeUndefined();
    expect(lstatSync(join(sandbox.root, ".pi", "settings.json"), { throwIfNoEntry: false })).toBeUndefined();
    expect(lstatSync(entry("beta")).isDirectory()).toBe(true);
  });

  it("writes nothing in Claude when a Pi conflict blocks the run", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("beta");
    sandbox.writeContract({ beta: { pi: false } });
    sandbox.writeJson(".pi/settings.json", { skills: ["+../.agents/skills/beta"] });

    const result = await sandbox.cli("sync");

    expect(result.code).toBe(1);
    expect(lstatSync(claudeSkills(), { throwIfNoEntry: false })).toBeUndefined();
    expect(JSON.parse(readFileSync(join(sandbox.root, ".pi", "settings.json"), "utf8"))).toEqual({
      skills: ["+../.agents/skills/beta"],
    });
  });

  it("rolls back the links it created when the manifest cannot be written", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("beta");
    await sandbox.cli("sync");
    sandbox.writeSkill("gama");
    chmodSync(manifestPath(), 0o444);

    try {
      const result = await sandbox.cli("sync");

      if (process.getuid?.() === 0) {
        return;
      }
      expect(result.code).toBe(1);
      expect(result.stderr).toContain("Não consegui gravar");
      expect(lstatSync(entry("gama"), { throwIfNoEntry: false })).toBeUndefined();
      expect(Object.keys(onDisk())).toEqual(["alfa", "beta"]);
    } finally {
      chmodSync(manifestPath(), 0o644);
    }
  });

  it("refuses a manifest that is a symbolic link, without writing through it", async () => {
    sandbox.writeSkill("alfa");
    await sandbox.cli("sync");
    const real = join(sandbox.root, "real-manifest.json");
    writeFileSync(real, readFileSync(manifestPath(), "utf8"));
    rmSync(manifestPath());
    symlinkSync(real, manifestPath());
    sandbox.writeSkill("beta");
    const before = readFileSync(real, "utf8");

    const result = await sandbox.cli("sync");

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("não é um arquivo de verdade");
    expect(readFileSync(real, "utf8")).toBe(before);
    expect(lstatSync(entry("beta"), { throwIfNoEntry: false })).toBeUndefined();
  });

  it("rejects manifest keys that escape the generated directory", async () => {
    sandbox.writeSkill("alfa");
    await sandbox.cli("sync");
    symlinkSync("target", join(sandbox.root, "outside-link"));
    sandbox.writeJson(".claude/skills/.skills-sync.json", {
      version: 1,
      provider: "claude",
      links: { "../../outside-link": "target", alfa: "../../.agents/skills/alfa" },
    });

    const result = await sandbox.cli("sync");

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("chave inválida");
    expect(readlinkSync(join(sandbox.root, "outside-link"))).toBe("target");
  });

  it("restores the Pi settings when the Claude half fails", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("beta");
    sandbox.writeContract({ beta: { pi: false } });
    sandbox.writeJson(".pi/settings.json", { theme: "x" });
    const settingsFile = join(sandbox.root, ".pi", "settings.json");
    const before = readFileSync(settingsFile, "utf8");
    mkdirSync(claudeSkills(), { recursive: true });
    writeFileSync(manifestPath(), "{}\n");
    chmodSync(manifestPath(), 0o444);
    chmodSync(claudeSkills(), 0o555);

    try {
      const result = await sandbox.cli("sync");

      if (process.getuid?.() === 0) {
        return;
      }
      expect(result.code).toBe(1);
      expect(readFileSync(settingsFile, "utf8")).toBe(before);
    } finally {
      chmodSync(claudeSkills(), 0o755);
      chmodSync(manifestPath(), 0o644);
    }
  });
});

describe("skills sync: simulação e contrato", () => {
  it("writes nothing with --dry-run and lists what it would do", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("beta");

    const result = await sandbox.cli("sync", "--dry-run");

    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("simulação, nada foi escrito");
    expect(result.stdout).toContain("2 criariam");
    expect(result.stdout).toContain("criaria");
    expect(result.stdout).toContain("-> ../../.agents/skills/alfa");
    expect(lstatSync(claudeSkills(), { throwIfNoEntry: false })).toBeUndefined();
  });

  it("previews removals with --dry-run without touching the links", async () => {
    sandbox.writeSkill("alfa");
    await sandbox.cli("sync");
    const manifestBefore = readFileSync(manifestPath(), "utf8");
    sandbox.writeContract({ alfa: { claude: false } });

    const result = await sandbox.cli("sync", "--dry-run");

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("1 removeria");
    expect(readlinkSync(entry("alfa"))).toBe("../../.agents/skills/alfa");
    expect(readFileSync(manifestPath(), "utf8")).toBe(manifestBefore);
  });

  it("prints the run as JSON with the stable contract", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("beta");

    const result = await sandbox.cli("sync", "--json");

    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      version: 2,
      dryRun: false,
      applied: true,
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
    sandbox.writeSkill("alfa");

    const result = await sandbox.cli("sync", "--force");

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Argumento desconhecido: --force");
    expect(result.stderr).toContain("pnpm skills sync [--dry-run] [--json]");
    expect(lstatSync(claudeSkills(), { throwIfNoEntry: false })).toBeUndefined();
  });

  it("does nothing when no skill is declared", async () => {
    mkdirSync(join(sandbox.root, ".agents", "skills"), { recursive: true });

    const result = await sandbox.cli("sync");

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("0 criados");
    expect(lstatSync(claudeSkills(), { throwIfNoEntry: false })).toBeUndefined();
  });

  it("leaves the claude context with nothing out of sync", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("beta", { metadata: false });
    sandbox.writeSkill("gama");
    sandbox.writeContract({ gama: { claude: false } });

    const synced = await sandbox.cli("sync");
    const context = await sandbox.cli("context", "--provider", "claude", "--json");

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
    mkdirSync(join(sandbox.root, "diretorio"), { recursive: true });
    writeFileSync(join(sandbox.root, "arquivo"), "x\n");
    symlinkSync("arquivo", join(sandbox.root, "link"));

    expect(describeEntry(join(sandbox.root, "ausente"))).toEqual({ kind: "absent" });
    expect(describeEntry(join(sandbox.root, "link"))).toEqual({ kind: "link", target: "arquivo" });
    expect(describeEntry(join(sandbox.root, "diretorio"))).toEqual({
      kind: "other",
      type: "directory",
      detail: "diretório",
    });
    expect(describeEntry(join(sandbox.root, "arquivo"))).toEqual({
      kind: "other",
      type: "file",
      detail: "arquivo",
    });
  });
});
