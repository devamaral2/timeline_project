import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSandbox, definition, type Sandbox } from "./testing/sandbox";

let sandbox: Sandbox;

beforeEach(() => {
  sandbox = createSandbox("context");
});

afterEach(() => {
  sandbox.remove();
});

interface ContextSkillJson {
  name: string;
  origin: string;
  reasons: { code: string; detail: string }[];
}

interface ProviderJson {
  provider: string;
  notes: string[];
  visible: ContextSkillJson[];
  hidden: ContextSkillJson[];
  materialization: {
    directory: string;
    exists: boolean;
    declared: number;
    materialized: number;
  } | null;
}

interface ContextJson {
  version: number;
  root: string;
  scope: { included: string[]; excluded: string[] };
  providers: ProviderJson[];
}

function provider(report: ContextJson, name: string): ProviderJson {
  const found = report.providers.find((entry) => entry.provider === name);
  if (!found) {
    throw new Error(`provider ${name} ausente no relatório`);
  }
  return found;
}

function names(skills: ContextSkillJson[]): string[] {
  return skills.map((skill) => skill.name);
}

describe("skills context", () => {
  it("shows the canonical skills as visible for the three providers", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("beta");

    const result = await sandbox.cli("context");

    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    for (const name of ["codex", "pi"]) {
      expect(result.stdout).toContain(`${name}: 2 visíveis, 0 ocultas`);
    }
    // O claude não materializou nada neste checkout: o headline fala do disco, não do
    // que ele carregaria se alguém rodasse o `sync`.
    expect(result.stdout).toContain("claude: 0 materializadas de 2 declaradas, 2 ocultas");
    expect(result.stdout).toContain("alfa");
    expect(result.stdout).toContain(".agents/skills/alfa/SKILL.md");
    expect(result.stdout).toContain("Fora do relatório: ~/.agents/skills");
  });

  it("keeps only the provider asked for", async () => {
    sandbox.writeSkill("alfa");

    const result = await sandbox.cli("context", "--provider", "pi");

    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("pi: 1 visível, 0 ocultas");
    expect(result.stdout).not.toContain("claude:");
    expect(result.stdout).not.toContain("codex:");
  });

  it("refuses a provider it does not know and writes nothing", async () => {
    sandbox.writeSkill("alfa");
    const before = sandbox.snapshot();

    const result = await sandbox.cli("context", "--provider", "omp");

    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Provider desconhecido: omp");
    expect(result.stderr).toContain("claude, codex, pi");
    expect(result.stderr).toContain("Uso:");
    expect(sandbox.snapshot()).toEqual(before);
  });

  it("rejects an argument it does not know", async () => {
    sandbox.writeSkill("alfa");

    const result = await sandbox.cli("context", "--json", "--nada");

    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Argumento desconhecido: --nada");
  });
});

describe("skills context: validade e metadados", () => {
  it("hides a skill with a broken frontmatter, naming the problem", async () => {
    sandbox.writeSkill("quebrada", { skillMarkdown: "# sem frontmatter\n" });

    const result = await sandbox.cli("context", "--provider", "codex", "--json");

    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout).providers[0].hidden).toEqual([
      {
        name: "quebrada",
        origin: ".agents/skills/quebrada/SKILL.md",
        reasons: [{ code: "invalida", detail: "SKILL.md com problemas: frontmatter-missing" }],
      },
    ]);
    expect(JSON.parse(result.stdout).providers[0].visible).toEqual([]);
  });

  it("gives a missing agents/openai.yaml its own reason", async () => {
    sandbox.writeSkill("sem-metadados", { metadata: false });
    sandbox.writeSkill("quebrada-e-sem-metadados", {
      skillMarkdown: definition("outro-nome"),
      metadata: false,
    });

    const result = await sandbox.cli("context", "--provider", "pi", "--json");
    const hidden = provider(JSON.parse(result.stdout), "pi").hidden;

    expect(hidden).toMatchObject([
      {
        name: "quebrada-e-sem-metadados",
        reasons: [
          { code: "invalida", detail: "SKILL.md com problemas: name-mismatch" },
          { code: "metadado-ausente", detail: "falta agents/openai.yaml" },
        ],
      },
      { name: "sem-metadados", reasons: [{ code: "metadado-ausente" }] },
    ]);
  });

  it("shows hidden skills and their reasons in the human output", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("sem-metadados", { metadata: false });

    const result = await sandbox.cli("context", "--provider", "claude");

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("claude: 0 materializadas de 1 declarada, 2 ocultas");
    expect(result.stdout).toContain("sem-metadados");
    expect(result.stdout).toContain("oculta");
    expect(result.stdout).toContain("metadado-ausente: falta agents/openai.yaml");
    expect(result.stdout).toContain(".agents/skills/sem-metadados/SKILL.md");
  });
});

describe("skills context: distribuição declarada", () => {
  function contract(assignments: Record<string, Record<string, boolean>>): void {
    sandbox.writeJson(".agents/skills.distribution.json", {
      version: 1,
      defaults: { claude: true, codex: true, pi: true },
      assignments,
    });
  }

  it("hides in pi and in claude what the distribution turned off, naming the file", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("beta");
    contract({ beta: { claude: false, pi: false } });

    const result = await sandbox.cli("context", "--json");
    const report = JSON.parse(result.stdout) as ContextJson;
    const reason = {
      code: "desligada",
      detail: "desligada pela distribuição (.agents/skills.distribution.json)",
    };

    expect(result.code).toBe(0);
    expect(names(provider(report, "pi").visible)).toEqual(["alfa", "beta"]);
    expect(provider(report, "pi").hidden).toEqual([]);
    expect(provider(report, "pi").notes.join("\n")).toContain("beta");
    expect(provider(report, "pi").notes.join("\n")).toContain("sync");
    expect(provider(report, "claude").hidden).toEqual([
      {
        name: "alfa",
        origin: ".agents/skills/alfa/SKILL.md",
        reasons: [
          {
            code: "fora-de-sincronia",
            detail: "declarada para o claude, mas ausente de .claude/skills",
          },
        ],
      },
      { name: "beta", origin: ".agents/skills/beta/SKILL.md", reasons: [reason] },
    ]);
  });

  it("hides everything when the provider default is off, without inventing a per skill reason", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeJson(".agents/skills.distribution.json", {
      version: 1,
      defaults: { claude: false, codex: true, pi: true },
      assignments: {},
    });

    const result = await sandbox.cli("context", "--provider", "claude", "--json");
    const claude = provider(JSON.parse(result.stdout), "claude");

    expect(claude.visible).toEqual([]);
    expect(claude.hidden).toMatchObject([
      { name: "alfa", reasons: [{ code: "desligada", detail: expect.stringContaining("padrão") }] },
    ]);
  });

  it("does not let the distribution filter codex, and explains that it does not apply", async () => {
    sandbox.writeSkill("beta");
    contract({ beta: { codex: false } });

    const result = await sandbox.cli("context", "--provider", "codex");

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("codex: 1 visível, 0 ocultas");
    expect(result.stdout).toContain("não se aplica ao codex");
    expect(result.stdout).toContain("todas as skills canônicas");
  });
});

describe("skills context: padrões de .pi/settings.json", () => {
  function settings(skills: string[]): void {
    sandbox.writeJson(".pi/settings.json", { skills });
  }

  it("hides what an exclusion pattern names, quoting the pattern that did it", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("beta");
    settings(["!beta"]);

    const result = await sandbox.cli("context", "--provider", "pi", "--json");
    const pi = provider(JSON.parse(result.stdout), "pi");

    expect(result.code).toBe(0);
    expect(names(pi.visible)).toEqual(["alfa"]);
    expect(pi.hidden).toEqual([
      {
        name: "beta",
        origin: ".agents/skills/beta/SKILL.md",
        reasons: [
          { code: "desligada", detail: 'desligada por padrão de .pi/settings.json ("!beta")' },
        ],
      },
    ]);
  });

  it("only filters the pi slice, never the other providers", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("beta");
    settings(["!beta"]);

    const result = await sandbox.cli("context", "--json");
    const report = JSON.parse(result.stdout) as ContextJson;

    expect(names(provider(report, "pi").visible)).toEqual(["alfa"]);
    expect(names(provider(report, "claude").visible)).toEqual([]);
    expect(names(provider(report, "claude").hidden)).toEqual(["alfa", "beta"]);
    expect(names(provider(report, "codex").visible)).toEqual(["alfa", "beta"]);
  });

  it("applies the exact exclusion by path and the glob exclusion by directory name", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("beta");
    sandbox.writeSkill("gama");
    settings(["-beta", "-skills/gama", "!alf*"]);

    const result = await sandbox.cli("context", "--provider", "pi", "--json");
    const pi = provider(JSON.parse(result.stdout), "pi");

    expect(names(pi.visible)).toEqual(["beta", "gama"]);
    expect(pi.hidden.map((skill) => skill.reasons[0].detail)).toEqual([
      'desligada por padrão de .pi/settings.json ("!alf*")',
    ]);
  });

  it("resolves an exact include from .pi, not from .agents", async () => {
    sandbox.writeSkill("beta");
    settings(["!beta", "+skills/beta"]);

    const relative = await sandbox.cli("context", "--provider", "pi", "--json");
    expect(names(provider(JSON.parse(relative.stdout), "pi").visible)).toEqual([]);

    settings(["!beta", "+../.agents/skills/beta"]);
    const canonical = await sandbox.cli("context", "--provider", "pi", "--json");
    expect(names(provider(JSON.parse(canonical.stdout), "pi").visible)).toEqual(["beta"]);
  });

  it("uses Pi character classes in exclusion globs", async () => {
    sandbox.writeSkill("alfa");
    settings(["![ab]lfa"]);

    const result = await sandbox.cli("context", "--provider", "pi", "--json");

    expect(names(provider(JSON.parse(result.stdout), "pi").hidden)).toEqual(["alfa"]);
  });

  it("warns that the project settings only count with trust", async () => {
    sandbox.writeSkill("alfa");
    settings(["!beta"]);

    const result = await sandbox.cli("context", "--provider", "pi");

    expect(result.stdout).toContain("trust");
  });

  it("fails when .pi/settings.json is not valid JSON, without writing anything", async () => {
    sandbox.writeSkill("alfa");
    mkdirSync(join(sandbox.root, ".pi"), { recursive: true });
    writeFileSync(join(sandbox.root, ".pi", "settings.json"), "{nope");
    const before = sandbox.snapshot();

    const result = await sandbox.cli("context", "--provider", "pi");

    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain(".pi/settings.json");
    expect(sandbox.snapshot()).toEqual(before);
  });
});

describe("skills context: colisão de nome", () => {
  it("names the winner and marks the canonical copy as ignored", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("alfa", { directory: ".pi/skills" });

    const result = await sandbox.cli("context", "--provider", "pi", "--json");
    const pi = provider(JSON.parse(result.stdout), "pi");

    expect(result.code).toBe(0);
    expect(pi.visible).toEqual([
      { name: "alfa", origin: ".pi/skills/alfa/SKILL.md", reasons: [] },
    ]);
    expect(pi.hidden).toEqual([
      {
        name: "alfa",
        origin: ".agents/skills/alfa/SKILL.md",
        reasons: [
          { code: "colisao", detail: "colisão de nome: vence .pi/skills/alfa/SKILL.md" },
        ],
      },
    ]);
  });

  it("does not collide where the provider does not read .pi/skills", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("alfa", { directory: ".pi/skills" });

    const result = await sandbox.cli("context", "--json");
    const report = JSON.parse(result.stdout) as ContextJson;

    expect(provider(report, "claude").visible).toEqual([]);
    expect(provider(report, "claude").hidden[0]?.reasons.map((reason) => reason.code)).toEqual([
      "fora-de-sincronia",
    ]);
    expect(provider(report, "codex").visible).toEqual([
      { name: "alfa", origin: ".agents/skills/alfa/SKILL.md", reasons: [] },
    ]);
  });

  it("includes a noncolliding project skill and validates the collision winner", async () => {
    sandbox.writeSkill("local-only", { directory: ".pi/skills" });
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("alfa", {
      directory: ".pi/skills",
      skillMarkdown: "# sem frontmatter\n",
    });

    const result = await sandbox.cli("context", "--provider", "pi", "--json");
    const pi = provider(JSON.parse(result.stdout), "pi");

    expect(pi.visible).toEqual([
      { name: "alfa", origin: ".agents/skills/alfa/SKILL.md", reasons: [] },
      { name: "local-only", origin: ".pi/skills/local-only/SKILL.md", reasons: [] },
    ]);
    expect(pi.hidden).toEqual([
      {
        name: "alfa",
        origin: ".pi/skills/alfa/SKILL.md",
        reasons: [{ code: "invalida", detail: "SKILL.md com problemas: frontmatter-missing" }],
      },
    ]);
  });

  it("chooses the collision winner after applying path overrides", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("alfa", { directory: ".pi/skills" });
    sandbox.writeJson(".pi/settings.json", { skills: ["-skills/alfa"] });

    const result = await sandbox.cli("context", "--provider", "pi", "--json");
    const pi = provider(JSON.parse(result.stdout), "pi");

    expect(pi.visible).toEqual([
      { name: "alfa", origin: ".agents/skills/alfa/SKILL.md", reasons: [] },
    ]);
    expect(pi.hidden).toEqual([
      {
        name: "alfa",
        origin: ".pi/skills/alfa/SKILL.md",
        reasons: [
          { code: "desligada", detail: 'desligada por padrão de .pi/settings.json ("-skills/alfa")' },
        ],
      },
    ]);
  });

  it("keeps both copies hidden when the settings exclusion also silences the winner", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("alfa", { directory: ".pi/skills" });
    sandbox.writeJson(".pi/settings.json", { skills: ["!alfa"] });

    const result = await sandbox.cli("context", "--provider", "pi", "--json");
    const pi = provider(JSON.parse(result.stdout), "pi");

    expect(pi.visible).toEqual([]);
    expect(names(pi.hidden)).toEqual(["alfa", "alfa"]);
    expect(pi.hidden.map((skill) => skill.origin)).toEqual([
      ".agents/skills/alfa/SKILL.md",
      ".pi/skills/alfa/SKILL.md",
    ]);
  });

  it("explains the collision and the discovery order in the human output", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("alfa", { directory: ".pi/skills" });

    const result = await sandbox.cli("context", "--provider", "pi");

    expect(result.stdout).toContain("colisao: colisão de nome: vence .pi/skills/alfa/SKILL.md");
    expect(result.stdout).toContain(".agents/skills/alfa/SKILL.md");
    expect(result.stdout).toContain(".pi/skills");
    expect(result.stdout).toContain("antes de .agents/skills");
  });
});

describe("skills context: .claude/skills no disco", () => {
  function linkCanonical(name: string): void {
    mkdirSync(join(sandbox.root, ".claude", "skills"), { recursive: true });
    symlinkSync(
      join(sandbox.root, ".agents", "skills", name),
      join(sandbox.root, ".claude", "skills", name),
      "dir",
    );
  }

  it("accepts a link that points at the canonical definition", async () => {
    sandbox.writeSkill("alfa");
    linkCanonical("alfa");

    const result = await sandbox.cli("context", "--provider", "claude", "--json");
    const claude = provider(JSON.parse(result.stdout), "claude");

    expect(claude.visible).toEqual([
      { name: "alfa", origin: ".agents/skills/alfa/SKILL.md", reasons: [] },
    ]);
    expect(claude.hidden).toEqual([]);
  });

  it("flags a declared skill that never reached .claude/skills", async () => {
    sandbox.writeSkill("alfa");
    mkdirSync(join(sandbox.root, ".claude", "skills"), { recursive: true });

    const result = await sandbox.cli("context", "--provider", "claude", "--json");
    const claude = provider(JSON.parse(result.stdout), "claude");

    expect(claude.visible).toEqual([]);
    expect(claude.hidden).toEqual([
      {
        name: "alfa",
        origin: ".agents/skills/alfa/SKILL.md",
        reasons: [
          {
            code: "fora-de-sincronia",
            detail: "declarada para o claude, mas ausente de .claude/skills",
          },
        ],
      },
    ]);
  });

  it("flags a copy on disk that does not point at the canonical definition", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("alfa", { directory: ".claude/skills" });

    const result = await sandbox.cli("context", "--provider", "claude", "--json");
    const claude = provider(JSON.parse(result.stdout), "claude");

    expect(claude.hidden).toEqual([
      {
        name: "alfa",
        origin: ".agents/skills/alfa/SKILL.md",
        reasons: [
          {
            code: "fora-de-sincronia",
            detail: "em .claude/skills, mas não aponta para .agents/skills/alfa",
          },
        ],
      },
    ]);
  });

  it("flags what is on disk but is not canonical at all", async () => {
    sandbox.writeSkill("alfa");
    linkCanonical("alfa");
    sandbox.writeSkill("fantasma", { directory: ".claude/skills" });

    const result = await sandbox.cli("context", "--provider", "claude", "--json");
    const claude = provider(JSON.parse(result.stdout), "claude");

    expect(names(claude.visible)).toEqual(["alfa"]);
    expect(claude.hidden).toEqual([
      {
        name: "fantasma",
        origin: ".claude/skills/fantasma/SKILL.md",
        reasons: [
          { code: "fora-de-sincronia", detail: "em .claude/skills, mas não é canônica" },
        ],
      },
    ]);
  });

  it("flags a skill that is off in the distribution but still on disk", async () => {
    sandbox.writeSkill("beta");
    linkCanonical("beta");
    sandbox.writeJson(".agents/skills.distribution.json", {
      version: 1,
      defaults: { claude: true, codex: true, pi: true },
      assignments: { beta: { claude: false } },
    });

    const result = await sandbox.cli("context", "--provider", "claude", "--json");
    const claude = provider(JSON.parse(result.stdout), "claude");

    expect(claude.visible).toEqual([]);
    expect(claude.hidden[0].reasons.map((reason) => reason.code)).toEqual([
      "desligada",
      "fora-de-sincronia",
    ]);
    expect(claude.hidden[0].reasons[1].detail).toContain("fora do conjunto declarado");
  });

  it("keeps the disk divergence explicit when .claude/skills does not exist", async () => {
    sandbox.writeSkill("alfa");

    const result = await sandbox.cli("context", "--provider", "claude", "--json");
    const claude = provider(JSON.parse(result.stdout), "claude");

    expect(result.code).toBe(0);
    expect(claude.visible).toEqual([]);
    expect(claude.hidden).toEqual([
      {
        name: "alfa",
        origin: ".agents/skills/alfa/SKILL.md",
        reasons: [
          {
            code: "fora-de-sincronia",
            detail: "declarada para o claude, mas ausente de .claude/skills",
          },
        ],
      },
    ]);
    expect(claude.notes.join("\n")).toContain("não há `.claude/skills`");
  });

  it("counts the materialized skills when the links are in place", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("beta");
    linkCanonical("alfa");

    const human = await sandbox.cli("context", "--provider", "claude");
    const json = await sandbox.cli("context", "--provider", "claude", "--json");

    expect(human.stdout).toContain("claude: 1 materializada de 2 declaradas, 1 oculta");
    expect(provider(JSON.parse(json.stdout), "claude").materialization).toEqual({
      directory: ".claude/skills",
      exists: true,
      declared: 2,
      materialized: 1,
    });
  });

  it("reports the divergence as data, for the providers that materialize files", async () => {
    sandbox.writeSkill("alfa");

    const result = await sandbox.cli("context", "--json");
    const report = JSON.parse(result.stdout) as ContextJson;

    expect(provider(report, "claude").materialization).toEqual({
      directory: ".claude/skills",
      exists: false,
      declared: 1,
      materialized: 0,
    });
    expect(provider(report, "codex").materialization).toBeNull();
    expect(provider(report, "pi").materialization).toBeNull();
  });

  it("does not compare the disk for the other providers", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("alfa", { directory: ".claude/skills" });

    const result = await sandbox.cli("context", "--json");
    const report = JSON.parse(result.stdout) as ContextJson;

    expect(provider(report, "pi").hidden).toEqual([]);
    expect(provider(report, "codex").hidden).toEqual([]);
  });
});

describe("skills context: contrato JSON e somente leitura", () => {
  it("returns a stable structure, with the scope spelled out", async () => {
    sandbox.writeSkill("alfa");

    const result = await sandbox.cli("context", "--json");
    const report = JSON.parse(result.stdout) as ContextJson;

    expect(result.code).toBe(0);
    expect(Object.keys(report)).toEqual(["version", "root", "scope", "providers"]);
    expect(report.version).toBe(1);
    expect(report.root).toBe(sandbox.root);
    expect(report.scope).toEqual({
      included: [
        ".agents/skills",
        ".agents/skills.distribution.json",
        ".pi/settings.json",
        ".pi/skills",
        ".claude/skills",
      ],
      excluded: ["~/.agents/skills", "~/.pi/agent/skills", "~/.claude/skills"],
    });
    expect(report.providers.map((entry) => entry.provider)).toEqual(["claude", "codex", "pi"]);
    for (const entry of report.providers) {
      expect(Object.keys(entry)).toEqual(["provider", "visible", "hidden", "materialization", "notes"]);
      if (entry.provider === "claude") {
        expect(entry.hidden[0]?.name).toBe("alfa");
      } else {
        expect(entry.visible[0]).toEqual({
          name: "alfa",
          origin: ".agents/skills/alfa/SKILL.md",
          reasons: [],
        });
      }
      expect(entry.notes.length).toBeGreaterThan(0);
    }
  });

  it("keeps the providers in the canonical order regardless of the order asked for", async () => {
    sandbox.writeSkill("alfa");

    const result = await sandbox.cli("context", "--provider", "pi", "--provider", "claude", "--json");

    expect(JSON.parse(result.stdout).providers.map((entry: ProviderJson) => entry.provider)).toEqual([
      "claude",
      "pi",
    ]);
  });

  it("never writes to the checked out repository", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("quebrada", { skillMarkdown: "# sem frontmatter\n", metadata: false });
    sandbox.writeSkill("alfa", { directory: ".pi/skills" });
    sandbox.writeSkill("fantasma", { directory: ".claude/skills" });
    sandbox.writeJson(".agents/skills.distribution.json", {
      version: 1,
      defaults: { claude: true, codex: true, pi: true },
      assignments: { quebrada: { pi: false } },
    });
    sandbox.writeJson(".pi/settings.json", { skills: ["!quebrada"] });
    const before = sandbox.snapshot();

    await sandbox.cli("context");
    await sandbox.cli("context", "--json");
    await sandbox.cli("context", "--provider", "pi", "--json");

    expect(sandbox.snapshot()).toEqual(before);
  });

  it("fails with a readable message outside the repository root", async () => {
    const result = await sandbox.cli("context");

    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Não encontrei .agents/skills");
  });

  it("fails when the distribution contract is broken, without rewriting it", async () => {
    sandbox.writeSkill("alfa");
    mkdirSync(join(sandbox.root, ".agents"), { recursive: true });
    writeFileSync(join(sandbox.root, ".agents", "skills.distribution.json"), '{"version": 9}');

    const result = await sandbox.cli("context", "--provider", "pi");

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("versão 9");
    expect(readFileSync(join(sandbox.root, ".agents", "skills.distribution.json"), "utf8")).toBe(
      '{"version": 9}',
    );
  });

  it("asks for the value of --provider", async () => {
    sandbox.writeSkill("alfa");

    const result = await sandbox.cli("context", "--provider");

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Falta o valor de --provider");
  });
});
