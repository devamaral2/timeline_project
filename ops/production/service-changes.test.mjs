// service-changes.sh decide, por servico, se o deploy reaproveita a imagem que ja roda. Aqui o script roda de
// verdade, num repositorio git temporario, e a tabela de entradas e conferida com os package.json do monorepo.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../..");
const SCRIPT = join(HERE, "service-changes.sh");

const ALL = ["api", "auth", "mcp", "web", "agent-box", "box-controller"];

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

describe("service-changes.sh num repositorio temporario", () => {
  let repo;
  let base;

  const commit = (files, message) => {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(repo, path)), { recursive: true });
      writeFileSync(join(repo, path), content);
    }
    git(repo, "add", "-A");
    git(repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", message);
    return git(repo, "rev-parse", "HEAD");
  };
  const decide = (service, from, to) =>
    execFileSync("bash", [SCRIPT, service, from, to], { cwd: repo, encoding: "utf8" }).trim();

  before(() => {
    repo = mkdtempSync(join(tmpdir(), "service-changes-"));
    git(repo, "init", "-q");
    base = commit({ "apps/api/a.ts": "1", "apps/web/w.ts": "1", "apps/mcp/m.ts": "1", "docs/x.md": "1" }, "base");
  });
  after(() => rmSync(repo, { recursive: true, force: true }));

  test("sem mudanca nenhuma, todos reaproveitam", () => {
    for (const service of ALL) assert.equal(decide(service, base, base), "reuse");
  });

  test("mudar so o web reconstroi o web e nada mais", () => {
    const head = commit({ "apps/web/w.ts": "2" }, "web");
    assert.equal(decide("web", base, head), "build");
    for (const service of ["api", "auth", "mcp"]) assert.equal(decide(service, base, head), "reuse");
  });

  test("documentacao e outros apps nao reconstroem nada", () => {
    const from = git(repo, "rev-parse", "HEAD");
    const head = commit({ "docs/x.md": "2", "apps/extension/e.ts": "1", "apps/mobile/m.kt": "1" }, "docs");
    for (const service of ["api", "auth", "mcp", "web"]) assert.equal(decide(service, from, head), "reuse");
  });

  test("um workspace compartilhado reconstroi so quem depende dele", () => {
    const head = commit({ "packages/timeline/src/t.ts": "1" }, "timeline");
    assert.equal(decide("api", base, head), "build");
    assert.equal(decide("web", base, head), "build");
    assert.equal(decide("auth", base, head), "reuse");
    assert.equal(decide("mcp", base, head), "reuse");
  });

  test("o computador e o controlador constroem so quando uma entrada deles muda", () => {
    for (const [path, expected] of [
      ["apps/agent-box/src/main.ts", ["agent-box"]],
      ["apps/agent-box/Dockerfile", ["agent-box"]],
      ["apps/box-controller/src/manifests.ts", ["box-controller"]],
      ["packages/runtime/src/user-box.ts", ["api", "auth", "mcp", "agent-box", "box-controller"]],
    ]) {
      const from = git(repo, "rev-parse", "HEAD");
      const head = commit({ [path]: `muda ${path}` }, `muda ${path}`);
      assert.deepEqual(ALL.filter((service) => decide(service, from, head) === "build").sort(), [...expected].sort(), path);
    }
  });

  test("lockfile reconstroi todos", () => {
    const from = git(repo, "rev-parse", "HEAD");
    const lock = commit({ "pnpm-lock.yaml": "x" }, "lock");
    for (const service of ALL) assert.equal(decide(service, from, lock), "build");
  });

  test("carregador do 1Password e .env.example reconstroem quem os leva na imagem, e o web e o computador nao", () => {
    for (const path of ["scripts/onepassword/loader.mjs", ".env.example"]) {
      const from = git(repo, "rev-parse", "HEAD");
      const head = commit({ [path]: "x" }, `muda ${path}`);
      for (const service of ["api", "auth"]) assert.equal(decide(service, from, head), "build", `${service} com ${path}`);
      for (const service of ["web", "agent-box", "mcp", "box-controller"]) assert.equal(decide(service, from, head), "reuse", `${service} com ${path}`);
    }
  });

  test("o worker, as migrations e os pacotes novos reconstroem a imagem da API, e so ela (#350)", () => {
    for (const path of ["apps/worker/src/main.ts", "scripts/db/migrate.cjs", "packages/agents/src/index.ts", "packages/claude-code/src/index.ts", "packages/routing/src/index.ts", "packages/voice/src/index.ts", "packages/sanitizer/src/index.ts", "packages/vault/src/index.ts", "packages/agent-files/src/index.ts", "packages/agents/migrations/0001_x.sql"]) {
      const from = git(repo, "rev-parse", "HEAD");
      const head = commit({ [path]: "1" }, `muda ${path}`);
      assert.equal(decide("api", from, head), "build", path);
      for (const service of ["auth", "mcp", "web"]) assert.equal(decide(service, from, head), "reuse", `${service} com ${path}`);
    }
  });

  test("@repo/runtime (o token por execucao do auth) reconstroi a API, o auth, o MCP, o controlador e o box, que o importam", () => {
    const from = git(repo, "rev-parse", "HEAD");
    const head = commit({ "packages/runtime/src/auth-run-token.ts": "1" }, "muda o token");
    for (const service of ["api", "auth", "mcp", "box-controller", "agent-box"]) assert.equal(decide(service, from, head), "build", service);
    assert.equal(decide("web", from, head), "reuse");
  });

  test("um nome de pasta que so comeca igual nao conta (apps/api-docs nao e apps/api)", () => {
    const before = git(repo, "rev-parse", "HEAD");
    const head = commit({ "apps/api-docs/readme.md": "1" }, "parecido");
    assert.equal(decide("api", before, head), "reuse");
  });

  test("mover um arquivo do web para fora dele conta como mudanca do web (o rename tem origem)", () => {
    const before = commit({ "apps/web/src/app/retired/page.tsx": "pagina antiga" }, "pagina no web");
    git(repo, "mv", "apps/web/src/app/retired/page.tsx", "docs/retired-page.tsx");
    git(repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "move para fora");
    assert.equal(decide("web", before, git(repo, "rev-parse", "HEAD")), "build");
  });

  test("nome de arquivo com acento nao escapa da comparacao (core.quotePath)", () => {
    const before = git(repo, "rev-parse", "HEAD");
    const head = commit({ "apps/web/src/app/ação/page.tsx": "1" }, "acento");
    assert.equal(decide("web", before, head), "build");
    assert.equal(decide("api", before, head), "reuse");
  });

  test("na duvida constroi: commit base desconhecido ou invalido", () => {
    const head = git(repo, "rev-parse", "HEAD");
    for (const service of ALL) {
      assert.equal(decide(service, "0".repeat(40), head), "build", service);
      assert.equal(decide(service, "nao-e-sha", head), "build", service);
    }
  });

  test("servico desconhecido falha em vez de reaproveitar", () => {
    assert.throws(() => decide("outro", base, base));
  });
});

describe("a tabela de entradas cobre as dependencias reais", () => {
  const readJson = (path) => JSON.parse(readFileSync(join(ROOT, path, "package.json"), "utf8"));
  const table = () => {
    const out = execFileSync(
      "bash",
      ["-c", `source "${SCRIPT}"; for s in "\${!SERVICE_INPUTS[@]}"; do echo "$s=\${SERVICE_INPUTS[$s]}"; done`],
      { encoding: "utf8" },
    );
    return Object.fromEntries(out.trim().split("\n").map((line) => [line.split("=")[0], line.split("=")[1].split(" ")]));
  };
  // Fecho transitivo de dependencias @repo/* a partir de uma pasta de workspace.
  const workspaceClosure = (dir, seen = new Set()) => {
    const pkg = readJson(dir);
    const deps = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.optionalDependencies };
    for (const name of Object.keys(deps).filter((n) => n.startsWith("@repo/"))) {
      const folder = ["apps", "packages"].map((p) => `${p}/${name.slice("@repo/".length)}`).find((f) => {
        try {
          return readJson(f).name === name;
        } catch {
          return false;
        }
      });
      assert.ok(folder, `workspace ${name} nao encontrado`);
      if (!seen.has(folder)) {
        seen.add(folder);
        workspaceClosure(folder, seen);
      }
    }
    return seen;
  };

  test("cada imagem lista o proprio app e todo workspace de que ele depende", () => {
    const inputs = table();
    assert.deepEqual(Object.keys(inputs).sort(), [...ALL].sort());
    for (const service of Object.keys(inputs)) {
      // A imagem da API tambem leva o worker (segundo container do pod) e o fecho de dependencias dele.
      const apps = service === "api" ? ["api", "worker"] : [service];
      const required = new Set(apps.flatMap((app) => [`apps/${app}`, ...workspaceClosure(`apps/${app}`)]));
      for (const folder of required) assert.ok(inputs[service].includes(folder), `${service} deveria listar ${folder}`);
    }
  });

  test("todo servico da tabela tem Dockerfile e o deploy-release.sh o constroi", () => {
    const script = readFileSync(join(HERE, "deploy-release.sh"), "utf8");
    for (const service of Object.keys(table())) {
      assert.ok(readFileSync(join(ROOT, "apps", service, "Dockerfile"), "utf8"));
      assert.match(script, new RegExp(`SERVICES=\\([^)]*\\b${service}\\b`));
    }
  });
});
