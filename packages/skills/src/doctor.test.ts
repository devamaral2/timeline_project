import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DoctorReport } from "./doctor";
import { declaredSkills } from "./sync";
import { createSandbox, definition, type Result, type Sandbox } from "./testing/sandbox";

let sandbox: Sandbox;

beforeEach(() => {
  sandbox = createSandbox("doctor");
});

afterEach(() => {
  sandbox.remove();
});

/** O CLI com o comando `doctor`: o resto da suíte só conhece este atalho. */
async function doctor(...argv: string[]): Promise<Result> {
  return sandbox.cli("doctor", ...argv);
}

function report(result: Result): DoctorReport {
  return JSON.parse(result.stdout) as DoctorReport;
}

function codes(result: Result): string[] {
  return report(result).findings.map((finding) => finding.code);
}

function metadataText(
  name: string,
  overrides: {
    display_name?: string | null;
    short_description?: string | null;
    default_prompt?: string | null;
  } = {},
): string {
  const displayName = "display_name" in overrides ? overrides.display_name : name;
  const shortDescription =
    "short_description" in overrides
      ? overrides.short_description
      : `Skill ${name} do repositório`;
  const defaultPrompt =
    "default_prompt" in overrides ? overrides.default_prompt : `Use $${name} para a tarefa`;
  const lines: string[] = ["interface:"];
  if (displayName !== null) {
    lines.push(`  display_name: "${displayName}"`);
  }
  if (shortDescription !== null) {
    lines.push(`  short_description: "${shortDescription}"`);
  }
  if (defaultPrompt !== null) {
    lines.push(`  default_prompt: "${defaultPrompt}"`);
  }
  return `${lines.join("\n")}\n`;
}

function writeClaudeLink(name: string, target = `../../.agents/skills/${name}`): void {
  const directory = join(sandbox.root, ".claude", "skills");
  mkdirSync(directory, { recursive: true });
  symlinkSync(target, join(directory, name), "dir");
}

/**
 * Deixa o repositório de mentira como um `pnpm skills sync` deixaria: um link em
 * `.claude/skills` para cada skill que a distribuição declara ao Claude. Sem isso, todo
 * repositório de mentira é um clone que nunca rodou o sync — e o `doctor` acusa o drift,
 * corretamente. Os testes de drift escolhem o disco à mão e não chamam este helper.
 */
function materializeClaude(): void {
  for (const name of declaredSkills(sandbox.root)) {
    writeClaudeLink(name);
  }
}

function writeSyncManifest(links: Record<string, string>): void {
  const directory = join(sandbox.root, ".claude", "skills");
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, ".skills-sync.json"),
    `${JSON.stringify({ version: 1, provider: "claude", links }, null, 2)}\n`,
  );
}

function writePiSettings(value: unknown): void {
  mkdirSync(join(sandbox.root, ".pi"), { recursive: true });
  writeFileSync(join(sandbox.root, ".pi", "settings.json"), `${JSON.stringify(value, null, 2)}\n`);
}

function writeMcpCatalog(file: string, text: string): void {
  const path = join(sandbox.root, ".agents", "mcp", file);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
}

function writePlugins(files: Record<string, string>): void {
  mkdirSync(join(sandbox.root, ".agents", "plugins"), { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(sandbox.root, ".agents", "plugins", name), text);
  }
}

describe("doctor", () => {
  it("responde que está tudo coerente num repositório sem achados", async () => {
    sandbox.writeSkill("alfa");

    materializeClaude();

    const result = await doctor();

    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout).toBe(
      "Nenhum achado: skills, distribuição (claude, pi) e catálogos (mcp, plugins) coerentes\n",
    );
  });

  it("recusa argumento desconhecido com o uso do comando", async () => {
    sandbox.writeSkill("alfa");

    const result = await doctor("--corrigir");

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Argumento desconhecido: --corrigir");
    expect(result.stderr).toContain("pnpm skills doctor [--check] [--json]");
    expect(result.stdout).toBe("");
  });

  it("relata skill sem SKILL.md, frontmatter quebrado e nome divergente", async () => {
    mkdirSync(join(sandbox.root, ".agents", "skills", "vazia"), { recursive: true });
    sandbox.writeSkill("sem-frontmatter", { skillMarkdown: "# sem frontmatter\n" });
    sandbox.writeSkill("divergente", {
      skillMarkdown: definition("outro-nome"),
    });

    const result = await doctor("--json");

    expect(result.code).toBe(0);
    expect(codes(result)).toEqual([
      "skill-frontmatter-ausente",
      "skill-md-ausente",
      "skill-metadado-ausente",
      "skill-nome-divergente",
    ]);
    expect(report(result).findings.map((finding) => finding.target)).toEqual([
      "sem-frontmatter",
      "vazia",
      "vazia",
      "divergente",
    ]);
    expect(report(result).ok).toBe(false);
  });

  it("relata o metadado do Codex ausente e cada campo fora do contrato", async () => {
    sandbox.writeSkill("sem-metadado", { metadata: false });
    sandbox.writeSkill("sem-display", { metadata: metadataText("sem-display", { display_name: null }) });
    sandbox.writeSkill("descr-curta", {
      metadata: metadataText("descr-curta", { short_description: "curta" }),
    });
    sandbox.writeSkill("sem-prompt", {
      metadata: metadataText("sem-prompt", { default_prompt: "Use a skill para a tarefa" }),
    });
    sandbox.writeSkill("yaml-quebrado", { metadata: "interface:\n  display_name: >\n    x\n" });

    materializeClaude();

    const result = await doctor("--json");

    expect(codes(result)).toEqual([
      "skill-metadado-ausente",
      "skill-metadado-invalido",
      "skill-metadado-invalido",
      "skill-metadado-invalido",
      "skill-metadado-invalido",
    ]);
    const details = report(result).findings.map((finding) => finding.detail);
    expect(details).toContain("falta interface.display_name em agents/openai.yaml");
    expect(details).toContain(
      "interface.short_description precisa ter de 25 a 64 caracteres em agents/openai.yaml (tem 5)",
    );
    expect(details).toContain(
      "interface.default_prompt precisa citar $sem-prompt em agents/openai.yaml",
    );
    expect(details).toContain("agents/openai.yaml não é YAML válido");
  });

  it("preserva a validação semântica do frontmatter e dos metadados YAML", async () => {
    sandbox.writeSkill("sem-descricao", {
      skillMarkdown: definition("sem-descricao", "# explanation"),
    });
    sandbox.writeSkill("descricao-valida", {
      skillMarkdown: `${definition("descricao-valida", "\"Uma descrição # válida\"")}`.replace(
        "\"Uma descrição # válida\"\n---",
        "\"Uma descrição # válida\" # comentário\n---",
      ),
    });
    sandbox.writeSkill("chave-duplicada", {
      metadata: metadataText("chave-duplicada").replace(
        "  display_name: \"chave-duplicada\"",
        "  display_name: \"chave-duplicada\"\n  display_name: \"outro\"",
      ),
    });
    sandbox.writeSkill("prototipo", {
      metadata: [
        "__proto__:",
        "  interface:",
        "    display_name: \"prototipo\"",
        "    short_description: \"Skill prototipo do repositório\"",
        "    default_prompt: \"Use $prototipo para a tarefa\"",
        "",
      ].join("\n"),
    });
    sandbox.writeSkill("comentario-no-mapa", {
      metadata: metadataText("comentario-no-mapa").replace("interface:", "interface: # campos"),
    });

    materializeClaude();

    const result = await doctor("--json");

    expect(report(result).findings).toEqual([
      {
        scope: "skill",
        code: "skill-frontmatter-invalido",
        target: "sem-descricao",
        detail: "frontmatter sem name/description ou bloco não fechado",
      },
      {
        scope: "skill",
        code: "skill-metadado-invalido",
        target: "chave-duplicada",
        detail: "agents/openai.yaml não é YAML válido",
      },
      {
        scope: "skill",
        code: "skill-metadado-invalido",
        target: "prototipo",
        detail: "falta interface em agents/openai.yaml",
      },
    ]);
  });

  it("relata nome de diretório fora do padrão kebab-case minúsculo", async () => {
    sandbox.writeSkill("Alfa");
    sandbox.writeSkill("com_underline");

    materializeClaude();

    const result = await doctor("--json");

    expect(codes(result)).toEqual(["skill-nome-invalido", "skill-nome-invalido"]);
    expect(report(result).findings.map((finding) => finding.target)).toEqual([
      "Alfa",
      "com_underline",
    ]);
  });

  it("relata a raiz de skills e as skills que são links simbólicos", async () => {
    mkdirSync(join(sandbox.root, "real", "alfa"), { recursive: true });
    writeFileSync(join(sandbox.root, "real", "alfa", "SKILL.md"), definition("alfa"));
    mkdirSync(join(sandbox.root, "real", "alfa", "agents"), { recursive: true });
    writeFileSync(join(sandbox.root, "real", "alfa", "agents", "openai.yaml"), metadataText("alfa"));
    mkdirSync(join(sandbox.root, ".agents", "skills"), { recursive: true });
    symlinkSync(join("..", "..", "real", "alfa"), join(sandbox.root, ".agents", "skills", "alfa"), "dir");
    sandbox.writeSkill("beta");
    writeFileSync(join(sandbox.root, "SKILL.real.md"), definition("gama"));
    sandbox.writeSkill("gama");
    rmSync(join(sandbox.root, ".agents", "skills", "gama", "SKILL.md"));
    symlinkSync(
      join("..", "..", "..", "SKILL.real.md"),
      join(sandbox.root, ".agents", "skills", "gama", "SKILL.md"),
    );

    materializeClaude();

    const result = await doctor("--json");

    expect(report(result).findings).toEqual([
      {
        scope: "skill",
        code: "skill-symlink",
        target: "alfa",
        detail: "o diretório da skill é um link simbólico",
      },
      {
        scope: "skill",
        code: "skill-symlink",
        target: "gama",
        detail: "SKILL.md é um link simbólico",
      },
    ]);
  });

  it("relata a raiz de skills não canônica e a ausência de skills", async () => {
    mkdirSync(join(sandbox.root, "real"), { recursive: true });
    mkdirSync(join(sandbox.root, ".agents"), { recursive: true });
    symlinkSync(join("..", "real"), join(sandbox.root, ".agents", "skills"), "dir");

    const symlinked = await doctor("--json");

    expect(codes(symlinked)).toEqual(["skill-raiz-nao-canonica", "skill-vazio"]);
    expect(report(symlinked).findings[0]?.detail).toBe(
      ".agents/skills não é um diretório real: é um link simbólico",
    );

    rmSync(join(sandbox.root, ".agents", "skills"));
    mkdirSync(join(sandbox.root, ".agents", "skills"));

    const empty = await doctor("--json");

    expect(codes(empty)).toEqual(["skill-vazio"]);
    expect(report(empty).findings[0]?.detail).toBe("nenhuma skill em .agents/skills");
  });

  it("só falha com --check: sem ele o relatório é informativo", async () => {
    sandbox.writeSkill("sem-metadado", { metadata: false });

    const reportOnly = await doctor();
    const checked = await doctor("--check");
    const checkedJson = await doctor("--check", "--json");

    expect(reportOnly.code).toBe(0);
    expect(reportOnly.stdout).toBe(
      "1 achado (1 skill)\n  skill-metadado-ausente  sem-metadado  falta agents/openai.yaml\n",
    );
    expect(checked.code).toBe(1);
    expect(checked.stdout).toBe(reportOnly.stdout);
    expect(checkedJson.code).toBe(1);
    expect(report(checkedJson)).toMatchObject({ version: 1, check: true, ok: false });
    expect(report(checkedJson).counts).toEqual({
      skill: 1,
      claude: 0,
      pi: 0,
      mcp: 0,
      plugins: 0,
    });
  });

  it("relata colisão de nome com uma skill de projeto do Pi", async () => {
    sandbox.writeSkill("alfa");
    mkdirSync(join(sandbox.root, ".pi", "skills", "alfa"), { recursive: true });
    writeFileSync(join(sandbox.root, ".pi", "skills", "alfa", "SKILL.md"), definition("alfa"));

    materializeClaude();

    const result = await doctor("--json");

    expect(report(result).findings).toEqual([
      {
        scope: "skill",
        code: "skill-colisao",
        target: "alfa",
        detail:
          "o nome também existe em .pi/skills/alfa, que o Pi descobre antes de .agents/skills",
      },
    ]);
  });

  it("transforma um .pi/skills inválido em achado e continua os outros catálogos", async () => {
    sandbox.writeSkill("alfa");
    mkdirSync(join(sandbox.root, ".pi"), { recursive: true });
    writeFileSync(join(sandbox.root, ".pi", "skills"), "não é diretório\n");
    writeMcpCatalog("quebrado.yaml", "servers: [\n");
    materializeClaude();

    const result = await doctor("--json");

    expect(report(result).findings.map((finding) => [finding.scope, finding.code, finding.target])).toEqual([
      ["skill", "skill-provider-invalido", ".pi/skills"],
      ["mcp", "mcp-catalogo-invalido", ".agents/mcp/quebrado.yaml"],
    ]);
  });

  it("relata o contrato de distribuição inválido em vez de desistir do relatório", async () => {
    sandbox.writeSkill("alfa");
    writeFileSync(join(sandbox.root, ".agents", "skills.distribution.json"), "{nao é json}\n");

    const result = await doctor("--json");

    expect(codes(result)).toEqual(["distribuicao-invalida"]);
    expect(report(result).findings[0]?.target).toBe(".agents/skills.distribution.json");
    expect(report(result).findings[0]?.detail).toContain("não é JSON válido");
  });
});

describe("doctor: drift da distribuição", () => {
  it("relata o .claude/skills ausente num clone que nunca rodou o sync", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("beta");

    const result = await doctor("--check", "--json");

    expect(result.code).toBe(1);
    expect(report(result).findings).toEqual([
      {
        scope: "claude",
        code: "claude-drift-ausente",
        target: ".claude/skills",
        detail:
          ".claude/skills não existe: 2 skills declaradas para o claude não foram materializadas; rode `pnpm skills sync`",
      },
    ]);
  });

  it("não relata o diretório ausente quando nada está declarado para o claude", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeContract({ alfa: { claude: false } });

    const result = await doctor("--json");

    expect(report(result).findings).toEqual([]);
  });

  it("para de reclamar depois que o sync materializa o diretório", async () => {
    sandbox.writeSkill("alfa");

    const before = await doctor("--check", "--json");
    const synced = await sandbox.cli("sync");
    const after = await doctor("--check", "--json");

    expect(before.code).toBe(1);
    expect(synced.code).toBe(0);
    expect(after.code).toBe(0);
    expect(report(after).findings).toEqual([]);
  });

  it("relata a skill declarada que não está materializada no .claude/skills", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("beta");
    writeClaudeLink("beta");

    const result = await doctor("--json");

    expect(report(result).findings).toEqual([
      {
        scope: "claude",
        code: "claude-drift-faltando",
        target: "alfa",
        detail: "declarada para o claude, mas ausente de .claude/skills",
      },
    ]);
  });

  it("relata o que está no disco e fora do conjunto declarado, com o motivo", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("beta");
    sandbox.writeContract({ beta: { claude: false } });
    writeClaudeLink("alfa");
    writeClaudeLink("beta");
    writeClaudeLink("manual");

    const result = await doctor("--json");

    expect(report(result).findings).toEqual([
      {
        scope: "claude",
        code: "claude-drift-sobrando",
        target: "beta",
        detail: "em .claude/skills, mas fora do conjunto declarado (desligada ou inválida)",
      },
      {
        scope: "claude",
        code: "claude-drift-sobrando",
        target: "manual",
        detail: "em .claude/skills, mas não é uma skill canônica de .agents/skills",
      },
    ]);
  });

  it("relata o link que existe mas não aponta para a skill canônica", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("beta");
    writeClaudeLink("alfa");
    writeClaudeLink("beta", "../../.agents/skills/alfa");

    const result = await doctor("--json");

    expect(report(result).findings).toEqual([
      {
        scope: "claude",
        code: "claude-drift-alvo",
        target: "beta",
        detail: "em .claude/skills, mas não aponta para .agents/skills/beta",
      },
    ]);
  });

  it("exige o link relativo esperado, não apenas o mesmo destino resolvido", async () => {
    sandbox.writeSkill("alfa");
    writeClaudeLink("alfa", join(sandbox.root, ".agents", "skills", "alfa"));

    const absolute = await doctor("--json");

    expect(report(absolute).findings).toEqual([
      {
        scope: "claude",
        code: "claude-drift-alvo",
        target: "alfa",
        detail: "em .claude/skills, mas não aponta para .agents/skills/alfa",
      },
    ]);

    rmSync(join(sandbox.root, ".claude", "skills", "alfa"));
    sandbox.writeSkill("alfa", { directory: ".claude/skills" });

    const directory = await doctor("--json");

    expect(report(directory).findings).toEqual([
      {
        scope: "claude",
        code: "claude-drift-alvo",
        target: "alfa",
        detail: "em .claude/skills, mas não aponta para .agents/skills/alfa",
      },
    ]);
  });

  it("recusa os diretórios pai do Claude e do Pi quando são links", async () => {
    sandbox.writeSkill("alfa");
    mkdirSync(join(sandbox.root, "fora", "claude", "skills"), { recursive: true });
    mkdirSync(join(sandbox.root, "fora", "pi"), { recursive: true });
    symlinkSync(join(sandbox.root, "fora", "claude"), join(sandbox.root, ".claude"), "dir");
    symlinkSync(join(sandbox.root, "fora", "pi"), join(sandbox.root, ".pi"), "dir");
    writeClaudeLink("alfa", join(sandbox.root, ".agents", "skills", "alfa"));

    const result = await doctor("--json");

    expect(report(result).findings.map((finding) => [finding.code, finding.target])).toEqual([
      ["claude-invalido", ".claude"],
      ["pi-settings-invalido", ".pi"],
    ]);
  });

  it("relata o manifesto que registra um link que o disco não confirma", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("gama");
    writeClaudeLink("alfa");
    writeClaudeLink("gama");
    writeSyncManifest({
      alfa: "../../.agents/skills/alfa",
      gama: "../../.agents/skills/alfa",
      fantasma: "../../.agents/skills/fantasma",
    });

    const result = await doctor("--json");

    expect(report(result).findings).toEqual([
      {
        scope: "claude",
        code: "claude-drift-manifesto",
        target: "fantasma",
        detail: "o manifesto registra um link, mas ele não está no disco",
      },
      {
        scope: "claude",
        code: "claude-drift-manifesto",
        target: "gama",
        detail:
          "o manifesto registra ../../.agents/skills/alfa, mas o link não aponta para lá",
      },
    ]);
  });

  it("relata o manifesto ilegível e o .claude/skills que não é diretório", async () => {
    sandbox.writeSkill("alfa");
    writeSyncManifest({});
    writeFileSync(join(sandbox.root, ".claude", "skills", ".skills-sync.json"), "{quebrado}\n");

    const broken = await doctor("--json");

    expect(codes(broken)).toEqual(["claude-drift-faltando", "claude-drift-manifesto"]);
    expect(report(broken).findings[1]?.detail).toContain(".skills-sync.json não é JSON válido");

    rmSync(join(sandbox.root, ".claude", "skills"), { recursive: true, force: true });
    mkdirSync(join(sandbox.root, ".claude"), { recursive: true });
    writeFileSync(join(sandbox.root, ".claude", "skills"), "não é diretório\n");

    const file = await doctor("--json");

    expect(codes(file)).toEqual(["claude-invalido"]);
    expect(report(file).findings[0]?.detail).toBe(
      ".claude/skills existe e não é um diretório: é arquivo",
    );
  });

  it("relata a skill desligada para o pi que não virou padrão no settings", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("beta");
    sandbox.writeContract({ beta: { pi: false } });

    materializeClaude();

    const result = await doctor("--json");

    expect(report(result).findings).toEqual([
      {
        scope: "pi",
        code: "pi-drift-faltando",
        target: "beta",
        detail: 'a distribuição desliga esta skill para o pi, mas não há "!beta" em .pi/settings.json',
      },
    ]);
  });

  it("não reclama do padrão do pi que a distribuição pede", async () => {
    sandbox.writeSkill("beta");
    sandbox.writeContract({ beta: { pi: false } });
    writePiSettings({ skills: ["!bug-*", "!beta"] });

    materializeClaude();

    const result = await doctor("--json");

    expect(report(result).findings).toEqual([]);
  });

  it("relata o padrão do pi que sobra e o que reativa a skill desligada", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("beta");
    sandbox.writeSkill("gama");
    sandbox.writeContract({ beta: { pi: false }, gama: { pi: false } });
    writePiSettings({ skills: ["!alfa", "!beta", "!gama", "+../.agents/skills/gama"] });

    materializeClaude();

    const result = await doctor("--json");

    expect(report(result).findings).toEqual([
      {
        scope: "pi",
        code: "pi-drift-reativada",
        target: "gama",
        detail:
          'o padrão "+../.agents/skills/gama" de .pi/settings.json reativa esta skill que a distribuição desliga',
      },
      {
        scope: "pi",
        code: "pi-drift-sobrando",
        target: "alfa",
        detail: 'há "!alfa" em .pi/settings.json, mas a distribuição não desliga esta skill para o pi',
      },
    ]);
  });

  it("não reativa uma skill canônica com um caminho resolvido a partir de .agents", async () => {
    sandbox.writeSkill("gama");
    sandbox.writeContract({ gama: { pi: false } });
    writePiSettings({ skills: ["!gama", "+skills/gama"] });
    materializeClaude();

    const result = await doctor("--json");

    expect(report(result).findings).toEqual([]);
  });

  it("relata settings do pi ilegível ou que é um link", async () => {
    sandbox.writeSkill("beta");
    sandbox.writeContract({ beta: { pi: false } });
    mkdirSync(join(sandbox.root, ".pi"), { recursive: true });
    writeFileSync(join(sandbox.root, ".pi", "settings.json"), "{quebrado}\n");

    materializeClaude();
    const broken = await doctor("--json");

    expect(codes(broken)).toEqual(["pi-settings-invalido"]);
    expect(report(broken).findings[0]?.detail).toContain(".pi/settings.json não é JSON válido");

    rmSync(join(sandbox.root, ".pi", "settings.json"));
    writeFileSync(join(sandbox.root, "settings.real.json"), "{}\n");
    symlinkSync(join("..", "settings.real.json"), join(sandbox.root, ".pi", "settings.json"));

    const link = await doctor("--json");

    expect(codes(link)).toEqual(["pi-settings-invalido"]);
    expect(report(link).findings[0]?.detail).toContain("é um link para");
  });

  it("não repete o trecho do settings inválido no diagnóstico", async () => {
    const token = "ghp_0123456789abcdefghijklmnopqrstuvxyz";
    sandbox.writeSkill("alfa");
    mkdirSync(join(sandbox.root, ".pi"), { recursive: true });
    writeFileSync(
      join(sandbox.root, ".pi", "settings.json"),
      `{"skills": [], "token": "${token}"`,
    );
    materializeClaude();

    const result = await doctor("--json");

    expect(codes(result)).toEqual(["pi-settings-invalido"]);
    expect(result.stdout).not.toContain("ghp_");
    expect(result.stdout).not.toContain("abcdefghijklmnop");
  });
});

describe("doctor: somente leitura", () => {
  it("não escreve nada no disco, nem com achados de todas as áreas", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("sem-metadado", { metadata: false });
    sandbox.writeSkill("beta");
    sandbox.writeContract({ beta: { claude: false, pi: false } });
    writeClaudeLink("beta");
    writeMcpCatalog(
      "examples/server.example.yaml",
      "schemaVersion: 1\nservers:\n  solto:\n    transport: http\n    url: https://x.example/mcp\n",
    );
    writePlugins({
      "manifest.yaml":
        "schemaVersion: 1\nplugins:\n  linear:\n    example: linear.example.yaml\n    auth: external-connector\n    permissions: [issues:read-write]\n",
      "linear.example.yaml":
        "name: linear\nauth:\n  source: external-connector\n  token: never-committed\npermissions: [issues:read-write]\n",
    });

    const before = sandbox.snapshot();
    const checked = await doctor("--check", "--json");
    const consulted = await doctor("--check", "--json");
    const after = sandbox.snapshot();

    expect(checked.code).toBe(1);
    expect(report(checked).findings.length).toBeGreaterThan(0);
    expect(consulted.stdout).toBe(checked.stdout);
    expect(after).toEqual(before);
  });

  it("diz, em modo humano, que o doctor só diagnostica", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("beta");
    writeClaudeLink("beta");

    const result = await doctor();

    expect(result.code).toBe(0);
    expect(result.stdout).toContain(
      "nota: o doctor só diagnostica; `pnpm skills sync` corrige o que está declarado e não materializado.",
    );
  });
});

describe("doctor: catálogo de MCP", () => {
  const catalog = (servers: string): string =>
    `# Exemplo ilustrativo. Não contém credenciais.\nschemaVersion: 1\nservers:\n${servers}`;

  const validServers = [
    "  ai-memory:",
    "    transport: http",
    "    urlFromEnv: AI_MEMORY_MCP_URL",
    "    authFromEnv: AI_MEMORY_MCP_TOKEN",
    "    requiredScopes:",
    "      - project-memory",
    "  custom-command:",
    "    transport: stdio",
    "    commandFromEnv: EXAMPLE_MCP_COMMAND",
    "    args: []",
    "",
  ].join("\n");

  it("aceita um catálogo no formato documentado, com referências por ambiente", async () => {
    sandbox.writeSkill("alfa");
    writeMcpCatalog("examples/server.example.yaml", catalog(validServers));

    materializeClaude();

    const result = await doctor("--json");

    expect(report(result).findings).toEqual([]);
  });

  it("ignora catálogo de diretório local, onde mora credencial de verdade", async () => {
    const token = "ghp_0123456789abcdefghijklmnopqrstuvxyz";
    sandbox.writeSkill("alfa");
    writeMcpCatalog("examples/server.example.yaml", catalog(validServers));
    writeMcpCatalog(
      "local/servers.yaml",
      catalog(["  privado:", "    transport: http", `    token: ${token}`, ""].join("\n")),
    );

    materializeClaude();

    const checked = await doctor("--check", "--json");

    expect(report(checked).findings).toEqual([]);
    expect(checked.code).toBe(0);
    expect(checked.stdout).not.toContain("local");
    expect(checked.stdout).not.toContain("ghp_");
  });

  it("relata servidor sem transporte, sem endpoint e com transporte desconhecido", async () => {
    sandbox.writeSkill("alfa");
    writeMcpCatalog(
      "servers.yaml",
      catalog(
        [
          "  sem-transporte:",
          "    urlFromEnv: A_URL",
          "  http-sem-endpoint:",
          "    transport: http",
          "  stdio-sem-comando:",
          "    transport: stdio",
          "  transporte-estranho:",
          "    transport: carrier-pigeon",
          "",
        ].join("\n"),
      ),
    );

    materializeClaude();

    const result = await doctor("--json");

    expect(report(result).findings).toEqual([
      {
        scope: "mcp",
        code: "mcp-servidor-invalido",
        target: ".agents/mcp/servers.yaml#http-sem-endpoint",
        detail: "falta url ou urlFromEnv para transport http",
      },
      {
        scope: "mcp",
        code: "mcp-servidor-invalido",
        target: ".agents/mcp/servers.yaml#sem-transporte",
        detail: "falta transport (http, sse ou stdio)",
      },
      {
        scope: "mcp",
        code: "mcp-servidor-invalido",
        target: ".agents/mcp/servers.yaml#stdio-sem-comando",
        detail: "falta command ou commandFromEnv para transport stdio",
      },
      {
        scope: "mcp",
        code: "mcp-servidor-invalido",
        target: ".agents/mcp/servers.yaml#transporte-estranho",
        detail: "transport não é http, sse nem stdio",
      },
    ]);
  });

  it("relata valor literal onde deveria haver referência, sem imprimir o valor", async () => {
    const token = "ghp_0123456789abcdefghijklmnopqrstuvxyz";
    sandbox.writeSkill("alfa");
    writeMcpCatalog(
      "examples/server.example.yaml",
      catalog(
        [
          "  literal-na-referencia:",
          "    transport: http",
          `    urlFromEnv: ${token}`,
          "  credencial-solta:",
          "    transport: http",
          "    url: https://memory.example/mcp",
          `    token: ${token}`,
          "  url-com-segredo:",
          "    transport: http",
          `    url: "https://user:${token}@memory.example/mcp"`,
          "",
        ].join("\n"),
      ),
    );

    materializeClaude();

    const result = await doctor("--json");

    expect(report(result).findings.map((finding) => [finding.code, finding.target, finding.detail])).toEqual([
      [
        "mcp-credencial-literal",
        ".agents/mcp/examples/server.example.yaml#credencial-solta.token",
        "token tem valor literal; credencial entra por referência de ambiente (*FromEnv)",
      ],
      [
        "mcp-credencial-literal",
        ".agents/mcp/examples/server.example.yaml#url-com-segredo.url",
        "url tem valor literal; credencial entra por referência de ambiente (*FromEnv)",
      ],
      [
        "mcp-referencia-invalida",
        ".agents/mcp/examples/server.example.yaml#literal-na-referencia.urlFromEnv",
        "urlFromEnv precisa nomear uma variável de ambiente, não um valor",
      ],
    ]);
    expect(result.stdout).not.toContain("ghp_");
    expect(result.stdout).not.toContain("abcdefghijklmnop");
  });

  it("confere segredos nas folhas de arrays e tipos de endpoints e referências", async () => {
    const token = "ghp_0123456789abcdefghijklmnopqrstuvxyz";
    sandbox.writeSkill("alfa");
    writeMcpCatalog(
      "examples/server.example.yaml",
      catalog(
        [
          "  array-com-segredo:",
          "    transport: stdio",
          "    command: example",
          `    args: [${token}]`,
          "  segredo-com-nome-de-env:",
          "    transport: http",
          "    url: https://memory.example/mcp",
          "    token: SECRET123",
          "  endpoint-invalido:",
          "    transport: http",
          "    url: false",
          "  comando-invalido:",
          "    transport: stdio",
          "    command: []",
          "  referencia-invalida:",
          "    transport: http",
          "    urlFromEnv: false",
          "  campos-que-nao-sao-credenciais:",
          "    transport: http",
          "    url: https://memory.example/mcp",
          "    auth: external-connector",
          "    author: Fulano",
          "",
        ].join("\n"),
      ),
    );

    materializeClaude();

    const result = await doctor("--json");

    expect(report(result).findings.map((finding) => [finding.code, finding.target])).toEqual([
      [
        "mcp-credencial-literal",
        ".agents/mcp/examples/server.example.yaml#array-com-segredo.args.0",
      ],
      [
        "mcp-credencial-literal",
        ".agents/mcp/examples/server.example.yaml#segredo-com-nome-de-env.token",
      ],
      [
        "mcp-referencia-invalida",
        ".agents/mcp/examples/server.example.yaml#referencia-invalida.urlFromEnv",
      ],
      [
        "mcp-servidor-invalido",
        ".agents/mcp/examples/server.example.yaml#comando-invalido",
      ],
      [
        "mcp-servidor-invalido",
        ".agents/mcp/examples/server.example.yaml#endpoint-invalido",
      ],
    ]);
    expect(result.stdout).not.toContain("ghp_");
    expect(result.stdout).not.toContain("SECRET123");
  });

  it("relata catálogo que não é YAML, que não é objeto e que fala outra versão", async () => {
    sandbox.writeSkill("alfa");
    writeMcpCatalog("quebrado.yaml", "servers: [\n");
    writeMcpCatalog("lista.yaml", "- a\n- b\n");
    writeMcpCatalog("versao.yaml", "schemaVersion: 2\nservers: {}\n");
    writeMcpCatalog("sem-servidores.yaml", "schemaVersion: 1\n");

    materializeClaude();

    const result = await doctor("--json");

    expect(report(result).findings.map((finding) => [finding.target, finding.detail])).toEqual([
      [".agents/mcp/lista.yaml", "o catálogo precisa ser um objeto YAML"],
      [".agents/mcp/quebrado.yaml", "linha 1: lista em linha sem \"]\""],
      [".agents/mcp/sem-servidores.yaml", "falta servers no catálogo"],
      [".agents/mcp/versao.yaml", "schemaVersion precisa ser 1"],
    ]);
  });
});

describe("doctor: manifesto de plugins", () => {
  const manifest = (plugins: string): string => `schemaVersion: 1\nplugins:\n${plugins}`;

  const linearExample = [
    "name: linear",
    "purpose: gestão do plano",
    "auth:",
    "  source: external-connector",
    "  token: never-committed",
    "permissions:",
    "  - issues:read-write",
    "",
  ].join("\n");

  it("aceita o manifesto e o exemplo sanitizado do plugin", async () => {
    sandbox.writeSkill("alfa");
    writePlugins({
      "manifest.yaml": manifest(
        [
          "  linear:",
          "    example: linear.example.yaml",
          "    auth: external-connector",
          "    permissions: [issues:read-write]",
          "",
        ].join("\n"),
      ),
      "linear.example.yaml": linearExample,
    });

    materializeClaude();

    const result = await doctor("--json");

    expect(report(result).findings).toEqual([]);
  });

  it("aceita sequência no nível da chave e comentário depois de uma lista em linha", async () => {
    sandbox.writeSkill("alfa");
    writePlugins({
      "manifest.yaml": manifest(
        [
          "  linear:",
          "    example: linear.example.yaml",
          "    auth: external-connector",
          "    permissions:",
          "    - issues:read-write",
          "  github:",
          "    example: github.example.yaml",
          "    auth: external-connector",
          "    permissions: [issues:read-write] # permitido",
          "",
        ].join("\n"),
      ),
      "linear.example.yaml": linearExample,
      "github.example.yaml": linearExample.replaceAll("linear", "github"),
    });

    materializeClaude();

    const result = await doctor("--json");

    expect(result.stderr).toBe("");
    expect(report(result).findings).toEqual([]);
  });

  it("relata exemplo ausente, exemplo órfão e divergências do exemplo", async () => {
    sandbox.writeSkill("alfa");
    writePlugins({
      "manifest.yaml": manifest(
        [
          "  linear:",
          "    example: linear.example.yaml",
          "    auth: external-connector",
          "    permissions: [issues:read-write]",
          "  gmail:",
          "    example: gmail.example.yaml",
          "    auth: external-connector",
          "    permissions: [mail:read]",
          "  calendario:",
          "    example: calendario.example.yaml",
          "    auth: external-connector",
          "    permissions: [calendar:read]",
          "",
        ].join("\n"),
      ),
      "linear.example.yaml": linearExample,
      "gmail.example.yaml": [
        "name: outro-nome",
        "auth:",
        "  source: user-session",
        "permissions:",
        "  - mail:read",
        "  - mail:send",
        "",
      ].join("\n"),
      "sobrando.example.yaml": "name: sobrando\n",
    });

    materializeClaude();

    const result = await doctor("--json");

    expect(Object.keys(report(result).findings[0] ?? {})).toEqual([
      "scope",
      "code",
      "target",
      "detail",
    ]);
    expect(
      report(result).findings.map((finding) => [finding.code, finding.target, finding.detail]),
    ).toEqual([
      [
        "plugin-exemplo-ausente",
        "calendario",
        "falta calendario.example.yaml em .agents/plugins",
      ],
      ["plugin-exemplo-divergente", "gmail", "o name do exemplo não é gmail"],
      [
        "plugin-exemplo-divergente",
        "gmail",
        "o auth.source do exemplo não é external-connector",
      ],
      [
        "plugin-exemplo-orfao",
        "sobrando.example.yaml",
        "o exemplo não é referenciado por .agents/plugins/manifest.yaml",
      ],
      [
        "plugin-permissao-desconhecida",
        "gmail",
        "a permissão permissions[1] do exemplo não está declarada no manifesto",
      ],
    ]);
  });

  it("relata credencial literal no exemplo sem imprimir o valor", async () => {
    const token = "ghp_0123456789abcdefghijklmnopqrstuvxyz";
    sandbox.writeSkill("alfa");
    writePlugins({
      "manifest.yaml": manifest(
        [
          "  linear:",
          "    example: linear.example.yaml",
          "    auth: external-connector",
          "    permissions: [issues:read-write]",
          "",
        ].join("\n"),
      ),
      "linear.example.yaml": [
        "name: linear",
        "auth:",
        "  source: external-connector",
        `  token: ${token}`,
        "permissions: [issues:read-write]",
        "",
      ].join("\n"),
    });

    materializeClaude();

    const result = await doctor("--json");

    expect(report(result).findings.map((finding) => [finding.code, finding.target])).toEqual([
      ["plugin-credencial-literal", "linear.auth.token"],
    ]);
    expect(result.stdout).not.toContain("ghp_");
    expect(result.stdout).not.toContain("abcdefghijklmnop");
  });

  it("não lê exemplos em diretórios locais nem fora do catálogo de plugins", async () => {
    const token = "ghp_0123456789abcdefghijklmnopqrstuvxyz";
    sandbox.writeSkill("alfa");
    writePlugins({
      "manifest.yaml": manifest(
        [
          "  local:",
          "    example: local/private.example.yaml",
          "    auth: external-connector",
          "    permissions: [issues:read-write]",
          "  externo:",
          "    example: ../mcp/local/private.yaml",
          "    auth: external-connector",
          "    permissions: [issues:read-write]",
          "",
        ].join("\n"),
      ),
    });
    mkdirSync(join(sandbox.root, ".agents", "plugins", "local"), { recursive: true });
    writeFileSync(
      join(sandbox.root, ".agents", "plugins", "local", "private.example.yaml"),
      `name: local\ntoken: ${token}\n`,
    );
    writeMcpCatalog("local/private.yaml", `name: externo\ntoken: ${token}\n`);

    materializeClaude();

    const result = await doctor("--json");

    expect(report(result).findings.map((finding) => [finding.code, finding.target])).toEqual([
      ["plugin-exemplo-invalido", "externo"],
      ["plugin-exemplo-invalido", "local"],
    ]);
    expect(result.stdout).not.toContain("ghp_");
  });

  it("não imprime uma permissão desconhecida que contém uma credencial", async () => {
    const token = "ghp_0123456789abcdefghijklmnopqrstuvxyz";
    sandbox.writeSkill("alfa");
    writePlugins({
      "manifest.yaml": manifest(
        [
          "  linear:",
          "    example: linear.example.yaml",
          "    auth: external-connector",
          "    permissions: [issues:read-write]",
          "",
        ].join("\n"),
      ),
      "linear.example.yaml": [
        "name: linear",
        "auth:",
        "  source: external-connector",
        `permissions: [${token}]`,
        "",
      ].join("\n"),
    });

    materializeClaude();

    const result = await doctor("--json");

    expect(report(result).findings.map((finding) => finding.code)).toEqual([
      "plugin-credencial-literal",
      "plugin-permissao-desconhecida",
    ]);
    expect(result.stdout).not.toContain("ghp_");
    expect(result.stdout).not.toContain("abcdefghijklmnop");
  });

  it("relata o exemplo referenciado que não é YAML de objeto", async () => {
    sandbox.writeSkill("alfa");
    writePlugins({
      "manifest.yaml": manifest(
        [
          "  linear:",
          "    example: linear.example.yaml",
          "    auth: external-connector",
          "    permissions: [issues:read-write]",
          "",
        ].join("\n"),
      ),
      "linear.example.yaml": "- só uma lista\n",
    });

    materializeClaude();

    const result = await doctor("--json");

    expect(report(result).findings.map((finding) => [finding.code, finding.detail])).toEqual([
      ["plugin-exemplo-invalido", "linear.example.yaml precisa ser um objeto YAML"],
    ]);
  });

  it("relata manifesto que não é YAML, sem schemaVersion e com plugin incompleto", async () => {
    sandbox.writeSkill("alfa");
    writePlugins({
      "manifest.yaml": manifest(
        [
          "  incompleto:",
          "    auth: external-connector",
          "    permissions: []",
          "",
        ].join("\n"),
      ),
    });

    materializeClaude();

    const incomplete = await doctor("--json");

    expect(report(incomplete).findings.map((finding) => finding.detail)).toEqual([
      "incompleto: falta example",
      "incompleto: permissions precisa ser uma lista de textos",
    ]);

    writeFileSync(join(sandbox.root, ".agents", "plugins", "manifest.yaml"), "schemaVersion: 1\nplugins: [\n");

    const broken = await doctor("--json");

    expect(codes(broken)).toEqual(["plugin-manifesto-invalido"]);

    writeFileSync(
      join(sandbox.root, ".agents", "plugins", "manifest.yaml"),
      "schemaVersion: 2\nplugins: {}\n",
    );

    const version = await doctor("--json");

    expect(report(version).findings.map((finding) => finding.detail)).toEqual([
      "schemaVersion precisa ser 1",
    ]);
  });
});

