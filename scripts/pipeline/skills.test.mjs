// O passo `skills` do gate local roda `pnpm skills doctor --check` no clone do commit: é o motor de
// `packages/skills` que confere as regras de skill, a distribuição declarada e o que ela materializou.
// Aqui o executável de verdade roda num checkout de mentira, para provar as duas metades do contrato:
// sem desvio entre declaração e disco o passo passa; com desvio ele falha e diz o que fazer.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { gateGroups } from "./plan.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const TSX = join(ROOT, "node_modules", ".bin", "tsx");
const CLI = join(ROOT, "packages", "skills", "src", "bin.ts");

/** Roda o motor com o mesmo modo do passo, num checkout de mentira. */
function doctorIn(root) {
  const result = spawnSync(TSX, [CLI, "doctor", "--check"], {
    cwd: root,
    encoding: "utf8",
  });
  assert.equal(result.error, undefined, `não consegui rodar ${TSX}: ${result.error}`);
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

function checkout() {
  const root = mkdtempSync(join(tmpdir(), "braid-pipeline-skills-"));
  writeSkill(root, "alfa");
  writeSkill(root, "beta");
  return root;
}

function writeSkill(root, name) {
  const directory = join(root, ".agents", "skills", name);
  mkdirSync(join(directory, "agents"), { recursive: true });
  writeFileSync(
    join(directory, "SKILL.md"),
    `---\nname: ${name}\ndescription: Descrição de ${name}.\n---\n\n# ${name}\n`,
  );
  writeFileSync(
    join(directory, "agents", "openai.yaml"),
    `interface:\n  display_name: "${name}"\n  short_description: "Skill ${name} do repositório"\n  default_prompt: "Use $${name} para a tarefa"\n`,
  );
}

/** A distribuição declarada: só a exceção de cada skill num provider. */
function declare(root, assignments) {
  writeFileSync(
    join(root, ".agents", "skills.distribution.json"),
    `${JSON.stringify({ version: 1, defaults: { claude: true, codex: true, pi: true }, assignments }, null, 2)}\n`,
  );
}

/** Materializa em `.claude/skills` o que a distribuição declara ao claude, como o sync faz. */
function syncClaude(root, names) {
  mkdirSync(join(root, ".claude", "skills"), { recursive: true });
  for (const name of names) {
    symlinkSync(
      join("..", "..", ".agents", "skills", name),
      join(root, ".claude", "skills", name),
      "dir",
    );
  }
}

test("o gate materializa e confere a distribuicao no primeiro grupo, junto do que e barato", () => {
  const groups = gateGroups({ mobileTests: false }, { workers: 3, scriptsDir: "/s" });
  const step = groups[0].find((candidate) => candidate.name === "skills");

  assert.ok(step, "o primeiro grupo do gate precisa do passo skills");
  // O passo roda `sync` e depois `doctor --check`: os artefatos gerados ficam fora do Git, entao
  // um checkout limpo chega sem eles e o gate so falha por incoerencia real.
  assert.equal(step.command, "bash");
  assert.deepEqual(step.args, ["/s/skills.sh"]);
});

test("o passo passa quando o disco concorda com a distribuição", () => {
  const root = checkout();
  try {
    syncClaude(root, ["alfa", "beta"]);

    const result = doctorIn(root);

    assert.equal(result.stderr, "");
    assert.equal(result.code, 0, result.stdout);
    assert.match(result.stdout, /Nenhum achado/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("o passo falha num clone limpo, sem .claude/skills, e pede o sync", () => {
  const root = checkout();
  try {
    const result = doctorIn(root);

    assert.equal(result.code, 1);
    assert.match(result.stdout, /claude-drift-ausente\s+\.claude\/skills\s/);
    assert.match(result.stdout, /2 skills declaradas para o claude não foram materializadas/);
    assert.match(result.stdout, /pnpm skills sync/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("o passo falha quando a distribuição desliga uma skill no pi e o settings não tem o padrão", () => {
  const root = checkout();
  try {
    declare(root, { beta: { pi: false } });

    const result = doctorIn(root);

    assert.equal(result.code, 1);
    assert.match(result.stdout, /pi-drift-faltando\s+beta\s/);
    assert.match(result.stdout, /"!beta" em \.pi\/settings\.json/);
    assert.match(result.stdout, /pnpm skills sync/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("o passo falha quando .claude/skills ainda tem a skill que a distribuição desligou", () => {
  const root = checkout();
  try {
    declare(root, { beta: { claude: false } });
    mkdirSync(join(root, ".claude", "skills"), { recursive: true });
    symlinkSync(
      join("..", "..", ".agents", "skills", "beta"),
      join(root, ".claude", "skills", "beta"),
      "dir",
    );

    const result = doctorIn(root);

    assert.equal(result.code, 1);
    assert.match(result.stdout, /claude-drift-sobrando\s+beta\s/);
    assert.match(result.stdout, /fora do conjunto declarado/);
    assert.match(result.stdout, /pnpm skills sync/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("o passo falha quando uma skill quebra o contrato, sem depender do Git", () => {
  const root = checkout();
  try {
    rmSync(join(root, ".agents", "skills", "beta", "agents"), { recursive: true, force: true });

    const result = doctorIn(root);

    assert.equal(result.code, 1);
    assert.match(result.stdout, /skill-metadado-ausente\s+beta\s+falta agents\/openai\.yaml/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("o executável do passo existe: sem tsx instalado o gate não roda", () => {
  assert.ok(existsSync(TSX), `falta ${TSX}: rode pnpm install`);
  assert.ok(existsSync(CLI), `falta ${CLI}`);
});

test("o script do passo materializa o clone do cwd e deixa o relatório do sync no log", () => {
  const root = checkout();
  try {
    writeFileSync(
      join(root, "package.json"),
      `${JSON.stringify({ private: true, scripts: { skills: `${TSX} ${CLI}` } })}\n`,
    );
    const script = join(ROOT, "scripts", "pipeline", "skills.sh");

    const clean = spawnSync("bash", [script], { cwd: root, encoding: "utf8" });

    assert.equal(clean.status, 0, clean.stdout + clean.stderr);
    assert.match(clean.stdout, /2 criados/);
    assert.ok(existsSync(join(root, ".claude", "skills", "alfa")), "o clone do cwd precisa ser materializado");

    // Um diretório manual no lugar de uma skill declarada é conflito: o passo falha e o motivo aparece.
    rmSync(join(root, ".claude", "skills", "beta"));
    mkdirSync(join(root, ".claude", "skills", "beta"));
    const conflict = spawnSync("bash", [script], { cwd: root, encoding: "utf8" });

    assert.equal(conflict.status, 1);
    assert.match(conflict.stdout, /conflito\s+beta/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
