// Roda o deploy-release.sh de verdade, com docker, kubectl, k3s e curl trocados por stubs que registram as chamadas,
// e uma "VPS" de mentira num diretorio temporario (o script usa /opt/braid; o teste reescreve o prefixo).
// Cobre a escolha entre construir e reaproveitar, o sed do manifesto e as tags que a limpeza preserva.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const SERVICES = ["api", "auth", "mcp", "web"];
const sha = (char) => char.repeat(40);
const OLD_PREVIOUS = sha("b");
const STALE = sha("c");

const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" }).trim();

describe("deploy-release.sh com stubs", () => {
  let root;
  let box; // o "/opt/braid"
  let src; // o checkout da VPS
  let bin;
  let base; // commit da imagem que roda
  let webChange; // commit que muda so o web
  let docsChange; // commit que muda so a documentacao

  const write = (path, content, mode) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
    if (mode) chmodSync(path, mode);
  };
  const commit = (files, message) => {
    for (const [path, content] of Object.entries(files)) write(join(src, path), content);
    git(src, "add", "-A");
    git(src, "commit", "-q", "-m", message);
    return git(src, "rev-parse", "HEAD");
  };

  // Estado do cenario: o que o cluster diz que roda, o que o k3s tem e o que existe no Docker.
  // `running` e a tag que todos os servicos usam; `tags` troca a de servicos especificos (um servico sem mudanca fica numa
  // imagem mais velha que a ultima release); `release` e o que o release.env registra (padrao: `running`).
  // `apiPort` e o que cada pod ve da porta da API; `apiHost` e quem atende o host publico dela.
  const deploy = ({ target, running = base, tags = {}, release = running, k3sHas = SERVICES, force = "", apiPort = {}, apiHost = "auth", stuck, statuses = "" }) => {
    write(join(root, "api-port-auth"), apiPort.auth ?? "ABERTA");
    write(join(root, "api-port-web"), apiPort.web ?? "FECHADA");
    write(join(root, "api-host"), apiHost);
    write(join(root, "stuck"), stuck ?? "");
    write(join(root, "statuses"), statuses);
    rmSync(join(root, "calls.log"), { force: true });
    write(join(box, "release.env"), `export SHA=${release}\n`);
    write(join(box, "previous-release.env"), `export SHA=${OLD_PREVIOUS}\n`);
    write(join(box, "force-rebuild"), force);
    if (!force) rmSync(join(box, "force-rebuild"));
    for (const service of SERVICES) write(join(root, `running-${service}`), tags[service] ?? running);
    write(join(root, "target"), target);
    write(join(root, "k3s-has"), k3sHas.join("\n"));
    git(src, "checkout", "-q", "--detach", target);
    const out = execFileSync("bash", [join(root, "deploy.sh"), target], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, STUB_ROOT: root, API_PORT_RETRY_DELAY: "0" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const calls = readFileSync(join(root, "calls.log"), "utf8").split("\n").filter(Boolean);
    return { out, calls, manifest: readFileSync(join(box, "k8s/apps.yaml"), "utf8") };
  };
  const built = ({ calls }) => SERVICES.filter((s) => calls.some((c) => c.startsWith("docker build") && c.includes(`-t braid-${s}:`)));
  const tagged = ({ calls }) => SERVICES.filter((s) => calls.some((c) => c.startsWith(`docker tag braid-${s}:`)));
  const imageOf = ({ manifest }, service) => manifest.match(new RegExp(`image: braid-${service}:([0-9a-f]{40})`))?.[1];

  before(() => {
    root = mkdtempSync(join(tmpdir(), "deploy-release-"));
    box = join(root, "opt/braid");
    src = join(box, "src");
    bin = join(root, "bin");
    for (const dir of ["k8s", "private", "bin"]) mkdirSync(join(box, dir), { recursive: true });
    mkdirSync(src, { recursive: true });
    git(src, "init", "-q");
    for (const file of ["service-changes.sh", "apps.template.yaml", "ingress.template.yaml"]) {
      mkdirSync(join(src, "ops/production"), { recursive: true });
      cpSync(join(HERE, file), join(src, "ops/production", file));
    }
    for (const stub of ["backup", "check-auth-schema"]) {
      write(join(src, `ops/production/${stub}.sh`), "#!/bin/bash\nexit 0\n");
    }
    for (const service of SERVICES) write(join(src, `apps/${service}/index.ts`), "1");
    git(src, "add", "-A");
    git(src, "commit", "-q", "-m", "base");
    base = git(src, "rev-parse", "HEAD");
    webChange = commit({ "apps/web/index.ts": "2" }, "web");
    docsChange = commit({ "docs/x.md": "1" }, "docs");

    write(join(box, "env.sh"), "export DOMAIN=x.test OP_ENVIRONMENT_ID=e\n");
    write(join(box, "private/onepassword-token"), "t");
    write(
      join(root, "deploy.sh"),
      readFileSync(join(HERE, "deploy-release.sh"), "utf8").replaceAll("/opt/braid", box),
    );

    const log = `echo "$(basename "$0") $*" >> "$STUB_ROOT/calls.log"`;
    write(
      join(bin, "docker"),
      `#!/bin/bash
${log}
if [[ "$1" == images ]]; then
  for s in api auth mcp web; do for t in $(cat "$STUB_ROOT"/running-*) ${OLD_PREVIOUS} ${STALE}; do echo "braid-$s:$t"; done; done
fi
exit 0
`,
      0o755,
    );
    write(
      join(bin, "kubectl"),
      `#!/bin/bash
${log}
if [[ "$*" == *"get deployment"* ]]; then printf 'braid-%s:%s' "$5" "$(cat "$STUB_ROOT/running-$5")"; fi
if [[ "$*" == *"rollout status deployment/"* && "$*" == *"deployment/$(cat "$STUB_ROOT/stuck") "* ]]; then exit 1; fi
if [[ "$*" == *"get pods -l app="*"jsonpath"* ]]; then echo pod-x; fi
if [[ "$*" == *"get pod pod-x"*".ready}"* ]]; then cat "$STUB_ROOT/statuses"; fi
if [[ "$*" == *"get svc postgres"* ]]; then exit 1; fi
if [[ "$*" == *"svc traefik"* ]]; then echo 10.0.0.1; fi
if [[ "$*" == *"exec deploy/"*"node:net"* ]]; then
  state=$(cat "$STUB_ROOT/api-port-\${4#deploy/}")
  if [[ "$state" == EXEC_FALHOU ]]; then exit 1; fi
  echo "$state"
fi
exit 0
`,
      0o755,
    );
    write(
      join(bin, "k3s"),
      `#!/bin/bash
${log}
if [[ "$*" == *"images list -q"* ]]; then
  for s in $(cat "$STUB_ROOT/k3s-has"); do echo "docker.io/library/braid-$s:$(cat "$STUB_ROOT/running-$s")"; done
elif [[ "$*" == *"images list"* ]]; then
  cat "$STUB_ROOT/target"
fi
exit 0
`,
      0o755,
    );
    write(
      join(bin, "curl"),
      `#!/bin/bash
if [[ "$*" == *"/api/tasks"* ]]; then printf 401; fi
if [[ "$*" == *"Host: api."*"/health/ready"* && "$(cat "$STUB_ROOT/api-host")" != auth ]]; then exit 22; fi
exit 0
`,
      0o755,
    );
  });
  after(() => rmSync(root, { recursive: true, force: true }));

  test("o passo de migrations, a API e o worker saem com a mesma imagem", () => {
    const { manifest } = deploy({ target: docsChange, running: webChange, force: "api" });
    const tags = [...manifest.matchAll(/image: braid-api:(\S+)/g)].map((match) => match[1]);
    assert.deepEqual(tags, [docsChange, docsChange, docsChange]);
  });

  /** O stderr de um deploy que nao termina. */
  const failure = (scenario) => {
    try {
      deploy(scenario);
    } catch (error) {
      return String(error.stderr);
    }
    assert.fail("o deploy deveria ter falhado");
  };

  test("o deploy nao termina com o worker fora, e o diagnostico diz qual container nao ficou pronto", () => {
    const stderr = failure({ target: webChange, stuck: "api", statuses: "init migrate true\napp api true\napp worker false\n" });
    assert.match(stderr, /Nao ficou pronto: worker/);
    assert.doesNotMatch(stderr, /Nao ficou pronto: (api|migrate)/);
    assert.equal(readFileSync(join(box, "release.env"), "utf8"), `export SHA=${base}\n`);
  });

  test("migration que falha: o diagnostico aponta o passo de migrations, e nao os dois que nem subiram", () => {
    const stderr = failure({ target: webChange, stuck: "api", statuses: "init migrate false\napp api false\napp worker false\n" });
    assert.match(stderr, /Nao ficou pronto: migrate/);
    assert.doesNotMatch(stderr, /Nao ficou pronto: (api|worker)/);
  });

  test("apaga a politica de rede antiga do MCP, sem falhar quando ela nao existe mais", () => {
    const { calls } = deploy({ target: webChange });
    assert.ok(calls.includes("kubectl -n braid delete networkpolicy mcp-from-hermes-only --ignore-not-found"));
  });

  test("o host publico da API vai para o auth, e nenhum Ingress aponta para o servico api", () => {
    deploy({ target: webChange });
    const ingresses = readFileSync(join(box, "k8s/ingresses.yaml"), "utf8").split(/^---$/m);
    const backendOf = (host) => ingresses.find((doc) => doc.includes(`host: ${host}`)).match(/name: (\S+)\s+port:\s+number: (\d+)/).slice(1);
    assert.deepEqual(backendOf("api.x.test"), ["auth", "3002"]);
    assert.deepEqual(backendOf("auth.x.test"), ["auth", "3002"]);
    assert.deepEqual(backendOf("web.x.test"), ["web", "3000"]);
  });

  test("a politica de rede da API aceita so o auth e o MCP, na porta 3001", () => {
    const { manifest } = deploy({ target: webChange });
    const policy = manifest.split(/^---$/m).find((doc) => doc.includes("name: api-from-auth-and-mcp-only"));
    assert.match(policy, /podSelector:\s+matchLabels: \{app: api\}\s+policyTypes: \[Ingress\]/);
    const allowed = [...policy.slice(policy.indexOf("ingress:")).matchAll(/matchLabels: \{app: (\w+)\}/g)].map((match) => match[1]);
    assert.deepEqual(allowed, ["auth", "mcp"]);
    assert.deepEqual([...policy.matchAll(/port: (\d+)/g)].map((match) => match[1]), ["3001"]);
  });

  test("o deploy falha, sem registrar a release, quando a API esta exposta ou nao da para provar o bloqueio", () => {
    const cases = {
      "o host da API nao chega ao auth": { apiHost: "api" },
      "outro pod alcanca a API": { apiPort: { web: "ABERTA" } },
      "nao deu para testar de outro pod": { apiPort: { web: "EXEC_FALHOU" } },
      "o nome da API nao resolve": { apiPort: { web: "SEM_DNS" } },
      "o auth nao alcanca a API": { apiPort: { auth: "FECHADA" } },
    };
    for (const [name, scenario] of Object.entries(cases)) {
      assert.throws(() => deploy({ target: webChange, ...scenario }), name);
      assert.equal(readFileSync(join(box, "release.env"), "utf8"), `export SHA=${base}\n`, name);
    }
  });

  test("so o web mudou: constroi o web e reaproveita os outros tres", () => {
    const result = deploy({ target: webChange });
    assert.deepEqual(built(result), ["web"]);
    assert.deepEqual(tagged(result), ["api", "auth", "mcp"]);
    for (const service of ["api", "auth", "mcp"]) assert.equal(imageOf(result, service), base, `${service} segue na imagem em uso`);
    assert.equal(imageOf(result, "web"), webChange);
    assert.match(result.calls.find((c) => c.startsWith("docker save")), new RegExp(`braid-mcp:${webChange}`));
    assert.equal(readFileSync(join(box, "release.env"), "utf8"), `export SHA=${webChange}\n`);
  });

  test("a limpeza preserva as tags em uso (mesmo mais velhas que a anterior), a anterior e a atual", () => {
    // O release.env diz webChange, mas api, auth e mcp seguem na imagem de base: sem o KEEP a limpeza as apagaria.
    const { calls } = deploy({
      target: docsChange,
      release: webChange,
      tags: { api: base, auth: base, mcp: base, web: webChange },
    });
    const removed = calls.filter((c) => c.startsWith("docker rmi") || c.includes("images rm")).join("\n");
    assert.ok(removed.includes(STALE), "tag velha fora de uso sai");
    assert.ok(removed.includes(OLD_PREVIOUS), "tag antiga sem uso sai");
    assert.ok(!removed.includes(base), "a imagem que os pods usam fica");
    assert.ok(!removed.includes(webChange), "a release anterior (rollback) fica");
    assert.ok(!removed.includes(docsChange), "a release atual fica");
  });

  test("nada que entre em imagem mudou: nao constroi nada e nao recria nenhum pod", () => {
    const result = deploy({ target: docsChange, running: webChange });
    assert.deepEqual(built(result), []);
    for (const service of SERVICES) assert.equal(imageOf(result, service), webChange);
  });

  test("force-rebuild constroi o servico pedido mesmo sem mudanca", () => {
    const result = deploy({ target: docsChange, running: webChange, force: "api\n" });
    assert.deepEqual(built(result), ["api"]);
    assert.equal(imageOf(result, "api"), docsChange);
    assert.equal(imageOf(result, "web"), webChange);
    assert.throws(() => readFileSync(join(box, "force-rebuild")), "o arquivo e apagado ao fim da release");
  });

  test("force-rebuild all constroi os quatro", () => {
    assert.deepEqual(built(deploy({ target: docsChange, running: webChange, force: "all" })), SERVICES);
  });

  test("imagem ausente do k3s: constroi esse servico em vez de reaproveitar", () => {
    const result = deploy({ target: docsChange, running: webChange, k3sHas: ["api", "auth", "web"] });
    assert.deepEqual(built(result), ["mcp"]);
  });

  test("commit da imagem em uso fora do clone: constroi tudo", () => {
    assert.deepEqual(built(deploy({ target: docsChange, running: sha("f") })), SERVICES);
  });

  test("o web refaz o estagio builder a cada build (nonce) e usa o segredo do 1Password", () => {
    const build = deploy({ target: webChange }).calls.find((c) => c.startsWith("docker build") && c.includes("braid-web:"));
    // Sem --no-cache (nem --no-cache-filter): o cache de base, pruner e deps vale; o BUILD_NONCE refaz so o builder.
    assert.doesNotMatch(build, /--no-cache/);
    assert.match(build, /--build-arg BUILD_NONCE=\d+/);
    assert.match(build, /--secret id=onepassword-token/);
  });
});
