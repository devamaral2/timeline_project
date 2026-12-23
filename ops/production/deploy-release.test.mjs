// Roda o deploy-release.sh de verdade, com docker, kubectl, k3s e curl trocados por stubs que registram as chamadas,
// e uma "VPS" de mentira num diretorio temporario (o script usa /opt/braid; o teste reescreve o prefixo).
// Cobre a escolha entre construir e reaproveitar, o sed do manifesto e as tags que a limpeza preserva.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { containersOfText } from "./manifest.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SERVICES = ["api", "auth", "mcp", "web", "agent-box", "box-controller"];
const APPS = ["api", "auth", "mcp", "web"];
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
  let boxChange; // commit que muda so o computador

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
  // `computers` sao as imagens dos Deployments dos computadores (o de quem dorme tambem); `"FALHA"` e a listagem que nao responde.
  // `firstRelease` e o cluster sem o controlador; `controller` descreve a falha dele; `extraImages` sao tags soltas no Docker e no k3s.
  const deploy = ({
    target,
    running = base,
    tags = {},
    release = running,
    k3sHas = SERVICES,
    force = "",
    apiPort = {},
    apiHost = "auth",
    refusedHost = "",
    computers = [],
    firstRelease = false,
    controller = {},
    extraImages = [],
    nodeIps = "203.0.113.7",
    apiServer = "10.0.0.5",
    stuck,
    statuses = "",
    waiting = "",
    mcpStatus = "401",
    internalStatus = "404",
    workerToken = "OK",
    authUser = "user-1",
    worker = "existe",
    workerPodsLeft = 0,
  }) => {
    write(join(root, "api-port-auth"), apiPort.auth ?? "ABERTA");
    write(join(root, "api-port-web"), apiPort.web ?? "FECHADA");
    write(join(root, "api-port-mcp"), apiPort.mcp ?? "FECHADA");
    write(join(root, "api-port-worker"), apiPort.worker ?? "FECHADA");
    // `worker`: o Deployment do worker ja existe no cluster ("existe") ou e a primeira release dele ("ausente").
    // `workerPodsLeft`: quantas consultas ainda veem um pod do worker depois do `scale ... --replicas=0` ("sempre": nunca sai).
    if (worker === "existe") write(join(root, "running-worker"), "x");
    else rmSync(join(root, "running-worker"), { force: true });
    write(join(root, "worker-pods-left"), String(workerPodsLeft));
    write(join(root, "api-host"), apiHost);
    write(join(root, "refused-host"), refusedHost);
    write(join(root, "stuck"), stuck ?? "");
    write(join(root, "statuses"), statuses);
    write(join(root, "waiting"), waiting);
    write(join(root, "mcp-status"), mcpStatus);
    write(join(root, "internal-status"), internalStatus);
    write(join(root, "worker-token"), workerToken);
    write(join(root, "auth-user"), authUser);
    rmSync(join(root, "calls.log"), { force: true });
    write(join(box, "release.env"), `export SHA=${release}\n`);
    write(join(box, "previous-release.env"), `export SHA=${OLD_PREVIOUS}\n`);
    write(join(box, "force-rebuild"), force);
    if (!force) rmSync(join(box, "force-rebuild"));
    for (const service of SERVICES) write(join(root, `running-${service}`), tags[service] ?? running);
    if (firstRelease) for (const service of ["agent-box", "box-controller"]) rmSync(join(root, `running-${service}`));
    write(join(root, "computers"), computers === "FALHA" ? "FALHA" : computers.join(" "));
    write(join(root, "controller-down"), controller.down ? "1" : "");
    write(join(root, "controller-apply-fails"), controller.applyFails ? "1" : "");
    write(join(root, "proxy-down"), controller.proxyDown ? "1" : "");
    write(join(root, "controller-termination"), controller.termination ?? "");
    write(join(root, "extra-images"), extraImages.join("\n"));
    write(join(root, "node-ips"), nodeIps);
    write(join(root, "api-server"), apiServer);
    write(join(root, "target"), target);
    write(join(root, "k3s-has"), k3sHas.join("\n"));
    git(src, "checkout", "-q", "--detach", target);
    const run = spawnSync("bash", [join(root, "deploy.sh"), target], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, STUB_ROOT: root, API_PORT_RETRY_DELAY: "0", WORKER_STOP_RETRY_DELAY: "0", WORKER_STOP_ATTEMPTS: "5" },
    });
    if (run.status !== 0) throw Object.assign(new Error(`deploy saiu com ${run.status}: ${run.stderr}`), { stderr: run.stderr });
    const calls = readFileSync(join(root, "calls.log"), "utf8").split("\n").filter(Boolean);
    const read = (path) => readFileSync(join(box, path), "utf8");
    return {
      out: run.stdout,
      all: run.stdout + run.stderr,
      calls,
      manifest: read("k8s/apps.yaml"),
      boxes: existsSync(join(box, "k8s/box-controller.yaml")) ? read("k8s/box-controller.yaml") : "",
      network: read("k8s/network-policies.yaml"),
    };
  };
  const built = ({ calls }) => SERVICES.filter((s) => calls.some((c) => c.startsWith("docker build") && c.includes(`-t braid-${s}:`)));
  const tagged = ({ calls }) => SERVICES.filter((s) => calls.some((c) => c.startsWith(`docker tag braid-${s}:`)));
  const imageOf = ({ manifest, boxes }, service) =>
    service === "agent-box"
      ? boxes.match(/name: AGENT_BOX_IMAGE, value: braid-agent-box:([0-9a-f]{40})/)?.[1]
      : (service === "box-controller" ? boxes : manifest).match(new RegExp(`image: braid-${service}:([0-9a-f]{40})`))?.[1];
  const removedBy = ({ calls }) => calls.filter((c) => c.startsWith("docker rmi") || c.includes("images rm")).join("\n");

  before(() => {
    root = mkdtempSync(join(tmpdir(), "deploy-release-"));
    box = join(root, "opt/braid");
    src = join(box, "src");
    bin = join(root, "bin");
    for (const dir of ["k8s", "bin"]) mkdirSync(join(box, dir), { recursive: true });
    mkdirSync(src, { recursive: true });
    git(src, "init", "-q");
    for (const file of ["service-changes.sh", "apps.template.yaml", "ingress.template.yaml", "box-controller.yaml", "network-policies.sh", "network-policies.template.yaml"]) {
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
    boxChange = commit({ "apps/agent-box/index.ts": "2" }, "computador");

    // Sem id de Environment e sem arquivo de token: o deploy nao acessa o 1Password.
    write(join(box, "env.sh"), "export DOMAIN=x.test\n");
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
  for s in ${SERVICES.join(" ")}; do for t in $(cat "$STUB_ROOT"/running-*) ${OLD_PREVIOUS} ${STALE}; do echo "braid-$s:$t"; done; done
  cat "$STUB_ROOT/extra-images"; echo
fi
exit 0
`,
      0o755,
    );
    write(
      join(bin, "kubectl"),
      `#!/bin/bash
${log}
if [[ "$*" == *"-n braid-boxes get deployments"* ]]; then
  [[ "$(cat "$STUB_ROOT/computers")" == FALHA ]] && exit 1
  cat "$STUB_ROOT/computers"
elif [[ "$*" == "-n braid get deployment worker --ignore-not-found -o name" ]]; then
  [[ -f "$STUB_ROOT/running-worker" ]] && echo deployment.apps/worker
elif [[ "$*" == "-n braid get pods -l app=worker -o name" ]]; then
  left=$(cat "$STUB_ROOT/worker-pods-left")
  if [[ "$left" == erro ]]; then exit 1
  elif [[ "$left" == sempre ]]; then echo pod/worker-x
  elif [[ "$left" -gt 0 ]]; then echo pod/worker-x; echo $((left - 1)) > "$STUB_ROOT/worker-pods-left"
  fi
elif [[ "$*" == *"get deployment"* ]]; then
  # A imagem do computador nao tem Deployment proprio: e a variavel que o controlador manda aos computadores.
  svc=$5; [[ "$*" == *AGENT_BOX_IMAGE* ]] && svc=agent-box
  [[ -f "$STUB_ROOT/running-$svc" ]] || exit 1
  printf 'braid-%s:%s' "$svc" "$(cat "$STUB_ROOT/running-$svc")"
fi
if [[ "$*" == *"get nodes"* ]]; then cat "$STUB_ROOT/node-ips"; fi
if [[ "$*" == *"endpointslices"*"addresses"* ]]; then cat "$STUB_ROOT/api-server"; fi
if [[ "$*" == *"endpointslices"*"ports"* ]]; then echo 6443; fi
if [[ "$*" == *"apply -f"*box-controller.yaml* && -s "$STUB_ROOT/controller-apply-fails" ]]; then echo "error: forbidden" >&2; exit 1; fi
if [[ "$*" == *"rollout status deployment/box-controller"* && -s "$STUB_ROOT/controller-down" ]]; then exit 1; fi
if [[ "$*" == *"rollout status deployment/egress-proxy"* && -s "$STUB_ROOT/proxy-down" ]]; then exit 1; fi
if [[ "$*" == *"get pods -l app=box-controller"*terminated.message* ]]; then cat "$STUB_ROOT/controller-termination"; fi
if [[ "$*" == *"rollout status deployment/"* && "$*" == *"deployment/$(cat "$STUB_ROOT/stuck") "* ]]; then exit 1; fi
if [[ "$*" == *"exec deploy/auth"* && "$*" == *"ORDER BY created_at"* ]]; then cat "$STUB_ROOT/auth-user"; fi
if [[ "$*" == *"exec deploy/worker"* && "$*" != *"node:net"* ]]; then cat "$STUB_ROOT/worker-token"; [[ "$(cat "$STUB_ROOT/worker-token")" == "OK" ]]; fi
if [[ "$*" == *"get pods -l app="*"jsonpath"* && "$*" != *terminated.message* ]]; then echo pod-x; fi
if [[ "$*" == *"get pod pod-x"*".ready}"* ]]; then cat "$STUB_ROOT/statuses"; fi
if [[ "$*" == *"get pod pod-x"*"waiting.message"* && "$*" != *".ready}"* ]]; then cat "$STUB_ROOT/waiting"; fi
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
  for s in $(cat "$STUB_ROOT/k3s-has"); do [[ -f "$STUB_ROOT/running-$s" ]] && echo "docker.io/library/braid-$s:$(cat "$STUB_ROOT/running-$s")"; done
  for i in $(cat "$STUB_ROOT/extra-images"); do echo "docker.io/library/$i"; done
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
${log}
if [[ "$*" == *"/api/tasks"* ]]; then printf 401; fi
if [[ "$*" == *"-X POST"*"Host: api."*"/mcp" ]]; then cat "$STUB_ROOT/mcp-status"; fi
if [[ "$*" == *"/internal/run-tokens"* ]]; then cat "$STUB_ROOT/internal-status"; fi
if [[ "$*" == *"Host: api."*"/health/ready"* && "$(cat "$STUB_ROOT/api-host")" != auth ]]; then exit 22; fi
if [[ "$*" == *"/.well-known/jwks.json"* && -s "$STUB_ROOT/refused-host" && "$*" == *"Host: $(cat "$STUB_ROOT/refused-host")"* ]]; then exit 22; fi
exit 0
`,
      0o755,
    );
  });
  after(() => rmSync(root, { recursive: true, force: true }));

  test("cada container referencia so o proprio Secret, obrigatorio; a API so o ConfigMap dela; o resto nenhum (ADR 0059, #461)", () => {
    const result = deploy({ target: docsChange, running: webChange });
    const rendered = containersOfText(`${result.manifest}\n---\n${result.boxes}`);
    const refs = Object.fromEntries(Object.entries(rendered).map(([container, { envFrom }]) => [container, envFrom]));
    // O Secret do servico e obrigatorio: sem ele o container nao sobe. So o ConfigMap da API, que nao e segredo, e opcional.
    const own = (kind, name) => ({ kind, name, optional: kind === "configMapRef" });

    assert.deepEqual(refs, {
      "api/migrate": [],
      "api/api": [own("configMapRef", "api-config")],
      "worker/worker": [own("secretRef", "worker-secrets")],
      "web/web": [],
      "auth/auth": [own("secretRef", "auth-secrets")],
      "mcp/mcp": [],
      "egress-proxy/egress-proxy": [],
      "box-controller/box-controller": [],
    });
    assert.doesNotMatch(result.manifest + result.boxes, /secretKeyRef|configMapKeyRef/);
    // Nenhum volume traz os objetos novos por outro caminho.
    assert.doesNotMatch(result.manifest + result.boxes, /secretName:|configMap: \{/);
  });

  test("a API recebe a publica do vault e nunca a privada, que so o Secret do worker traz (ADR 0066)", () => {
    const result = deploy({ target: docsChange, running: webChange });
    const rendered = containersOfText(`${result.manifest}\n---\n${result.boxes}`);
    // A publica chega pelo ConfigMap da API: um `env` no manifesto passaria por cima do que o dono enviou.
    assert.doesNotMatch(rendered["api/api"].raw, /VAULT_PUBLIC_KEY, value: /);
    assert.ok(rendered["api/api"].envFrom.some((ref) => ref.name === "api-config"));
    for (const [name, { raw, envFrom }] of Object.entries(rendered)) {
      if (name === "worker/worker") continue;
      assert.doesNotMatch(raw, /VAULT_PRIVATE_KEY/, name);
      assert.ok(!envFrom.some((ref) => ref.name === "worker-secrets"), name);
    }
  });

  test("a chave do modelo barato e do uso gratis so chega ao worker, pelo Secret dele (spec #436)", () => {
    const result = deploy({ target: docsChange, running: webChange });
    const rendered = containersOfText(`${result.manifest}\n---\n${result.boxes}`);
    for (const [name, { raw, envFrom }] of Object.entries(rendered)) {
      if (name === "worker/worker") continue;
      assert.doesNotMatch(raw, /FREE_MODEL_API_KEY/, name);
      assert.ok(!envFrom.some((ref) => ref.name === "worker-secrets"), name);
    }
    assert.ok(rendered["worker/worker"].envFrom.some((ref) => ref.name === "worker-secrets"));
  });

  test("o passo de migrations, a API e o worker saem com a mesma imagem, em dois Deployments", () => {
    const { manifest } = deploy({ target: docsChange, running: webChange, force: "api" });
    const tags = [...manifest.matchAll(/image: braid-api:(\S+)/g)].map((match) => match[1]);
    assert.deepEqual(tags, [docsChange, docsChange, docsChange]);
    assert.deepEqual(Object.keys(containersOfText(manifest)).filter((name) => /^(api|worker)\//.test(name)), ["api/migrate", "api/api", "worker/worker"]);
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
    const stderr = failure({ target: webChange, stuck: "worker", statuses: "app worker false\n" });
    assert.match(stderr, /Diagnostico do rollout de worker/);
    assert.match(stderr, /Nao ficou pronto: worker/);
    assert.doesNotMatch(stderr, /Nao ficou pronto: (api|migrate)/);
    assert.equal(readFileSync(join(box, "release.env"), "utf8"), `export SHA=${base}\n`);
  });

  test("Secret do servico que falta: o diagnostico diz qual Secret e qual comando o envia, e o deploy nao termina (#461)", () => {
    for (const [secret, service] of [["worker-secrets", "worker"], ["auth-secrets", "auth"]]) {
      const stderr = failure({
        target: webChange,
        stuck: service,
        statuses: "app worker false\n",
        waiting: `worker CreateContainerConfigError secret "${secret}" not found\n`,
      });
      assert.match(stderr, new RegExp(`Falta o Secret ${secret}`));
      assert.match(stderr, new RegExp(`pnpm secrets:push ${service}`));
    }
    const stderr = failure({ target: webChange, stuck: "worker", statuses: "app worker false\n", waiting: "worker ImagePullBackOff back-off\n" });
    assert.doesNotMatch(stderr, /Falta o Secret/);
  });

  test("migration que falha: o diagnostico aponta o passo de migrations, e nao os dois que nem subiram", () => {
    const scenario = { target: webChange, stuck: "api", statuses: "init migrate false\napp api false\n" };
    const stderr = failure(scenario);
    assert.match(stderr, /Nao ficou pronto: migrate/);
    assert.doesNotMatch(stderr, /Nao ficou pronto: (api|worker)/);
    // O worker nem e subido: nunca roda contra um banco que nao migrou.
    assert.doesNotMatch(readFileSync(join(root, "calls.log"), "utf8"), /scale deployment\/worker --replicas=1|rollout status deployment\/worker/);
  });

  test("apaga a politica de rede antiga do MCP, sem falhar quando ela nao existe mais", () => {
    const { calls } = deploy({ target: webChange });
    assert.ok(calls.includes("kubectl -n braid delete networkpolicy mcp-from-hermes-only --ignore-not-found"));
    assert.ok(calls.includes("kubectl -n braid delete networkpolicy mcp-from-api-only --ignore-not-found"));
    assert.ok(calls.includes("kubectl -n braid delete networkpolicy api-from-auth-and-mcp-only --ignore-not-found"));
    assert.ok(calls.includes("kubectl -n braid delete networkpolicy mcp-from-api-and-auth-only --ignore-not-found"));
  });

  test("a API e o auth sobem juntos, sem segurar o auth: uma publicacao so, sem versao convivendo (ADR 0070)", () => {
    const { calls } = deploy({ target: webChange });
    assert.equal(calls.filter((call) => call.includes("rollout pause") || call.includes("rollout resume")).length, 0);
    const at = (part) => calls.findIndex((call) => call.includes(part));
    assert.ok(at("apply -f " + join(box, "k8s/apps.yaml")) < at("rollout status deployment/api"), "aplica e espera a API");
    assert.ok(at("rollout status deployment/api") < at("rollout status deployment/auth"), "depois espera o auth");
  });

  test("se a API nao assenta, a release falha com o diagnostico do rollout", () => {
    const stuck = failure({ target: webChange, stuck: "api" });
    assert.match(stuck, /Diagnostico do rollout de api/);
  });

  test("a release prova que o /mcp do host da API responde 401 sem credencial", () => {
    const { calls } = deploy({ target: webChange });
    assert.ok(calls.some((call) => call.startsWith("curl ") && call.includes("-X POST") && call.includes("Host: api.x.test") && call.endsWith("/mcp")));
    assert.match(failure({ target: webChange, mcpStatus: "200" }), /api\.x\.test\/mcp sem credencial devolveu 200, e nao 401/);
  });

  test("a release prova que o auth atende pelos dois nomes publicos: a sonda de saude passa com qualquer nome", () => {
    const { calls } = deploy({ target: webChange });
    for (const host of ["auth.x.test", "api.x.test"]) {
      assert.ok(calls.some((call) => call.startsWith("curl ") && call.includes(`Host: ${host}`) && call.endsWith("/.well-known/jwks.json")), host);
      assert.match(failure({ target: webChange, refusedHost: host }), new RegExp(`O auth nao atende por ${host.replaceAll(".", "\\.")}: confira AUTH_PUBLIC_HOSTS`));
    }
  });

  test("a release prova que a rota de emissao interna responde 404 nos dois hosts publicos que chegam ao auth", () => {
    const { calls } = deploy({ target: webChange });
    for (const host of ["auth.x.test", "api.x.test"]) {
      assert.ok(calls.some((call) => call.startsWith("curl ") && call.includes(`Host: ${host}`) && call.includes("/internal/run-tokens")), host);
    }
    assert.match(failure({ target: webChange, internalStatus: "200" }), /auth\.x\.test\/internal\/run-tokens publico devolveu 200, e nao 404/);
  });

  test("depois de o worker subir, a release confere que ele consegue um token; se nao, avisa com o motivo e sem imprimir credencial", () => {
    const ok = deploy({ target: webChange });
    assert.ok(ok.calls.some((call) => call.includes("exec deploy/worker")));
    assert.ok(!ok.calls.some((call) => call.includes("-c worker")));
    assert.match(ok.out, /Worker: o auth emitiu o token da execucao com a credencial de servico/);
    assert.doesNotMatch(ok.all, /::warning title=Token do worker/);

    const semToken = deploy({ target: webChange, workerToken: "RECUSADO: o auth respondeu HTTP 401" });
    assert.match(semToken.all, /::warning title=Token do worker::.*RECUSADO: o auth respondeu HTTP 401/);
    assert.doesNotMatch(semToken.all, /Bearer |AUTH_CREDENTIAL_FILE=|credencial-valida/);
    assert.equal(readFileSync(join(box, "release.env"), "utf8"), `export SHA=${webChange}\n`, "o aviso nao trava a release");

    const semPessoa = deploy({ target: webChange, authUser: "" });
    assert.match(semPessoa.all, /::warning title=Token do worker::Nao deu para achar uma pessoa ativa/);
  });

  test("o host publico da API vai para o auth, e nenhum Ingress aponta para o servico api", () => {
    deploy({ target: webChange });
    const ingresses = readFileSync(join(box, "k8s/ingresses.yaml"), "utf8").split(/^---$/m);
    const backendOf = (host) => ingresses.find((doc) => doc.includes(`host: ${host}`)).match(/name: (\S+)\s+port:\s+number: (\d+)/).slice(1);
    assert.deepEqual(backendOf("api.x.test"), ["auth", "3002"]);
    assert.deepEqual(backendOf("auth.x.test"), ["auth", "3002"]);
    assert.deepEqual(backendOf("web.x.test"), ["web", "3000"]);
  });

  test("a rede do app e a deste checkout, com os enderecos do cluster: os dos nos fora da internet e o da API do Kubernetes liberado", () => {
    const { network } = deploy({ target: webChange });
    assert.doesNotMatch(network, /REPLACE_/);
    assert.match(network, /name: rede-nega-tudo/);
    assert.match(network, /except: \[203\.0\.113\.7\/32, 10\.0\.0\.0\/8,/);
    assert.match(network, /ipBlock: \{cidr: 10\.0\.0\.5\/32\}/);
  });

  test("a rede e aplicada logo depois dos manifestos, e as politicas antigas, que somariam com ela, saem so depois", () => {
    const { calls } = deploy({ target: webChange });
    const at = (part) => calls.findIndex((call) => call.includes(part));
    const apps = at("apply -f " + join(box, "k8s/apps.yaml"));
    const network = at("apply -f " + join(box, "k8s/network-policies.yaml"));
    assert.ok(apps >= 0 && network > apps, "um manifesto invalido do app nao deixa os pods antigos sob a rede nova");
    assert.ok(network < at("rollout status deployment/api"));
    for (const old of ["auth-internal-from-worker-only", "api-from-auth-only", "mcp-from-auth-only", "box-controller-from-auth-only"]) {
      assert.ok(at(`-n braid delete networkpolicy ${old} --ignore-not-found`) > network, old);
    }
  });

  test("sem os enderecos dos nos ou o da API do Kubernetes a release falha antes de parar o worker ou aplicar qualquer coisa", () => {
    // Uma listagem vazia, uma que so traz IPv6 e uma sem IPv4 valido: nenhuma deixa o `except` sem o endereco do no.
    const cases = [...["", "fe80::1", "  ", "no-1 nao-e-ip"].map((nodeIps) => ({ nodeIps })), { apiServer: "" }];
    for (const scenario of cases) {
      assert.throws(
        () => deploy({ target: docsChange, running: webChange, ...scenario }),
        (error) => /::error title=Rede do cluster::/.test(error.stderr),
        JSON.stringify(scenario),
      );
      const calls = readFileSync(join(root, "calls.log"), "utf8");
      assert.doesNotMatch(calls, /apply -f|scale deployment|delete networkpolicy/, JSON.stringify(scenario));
      assert.equal(readFileSync(join(box, "release.env"), "utf8"), `export SHA=${webChange}\n`, "a release que falhou nao vira a atual");
    }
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
      assert.doesNotMatch(readFileSync(join(root, "calls.log"), "utf8"), /apply -f \S*box-controller/, `${name}: os computadores ficam na versao antiga`);
    }
  });

  describe("a ordem do worker: parar, migrar, subir (ADR 0071)", () => {
    const at = (calls, part) => calls.findIndex((call) => call.includes(part));
    const APPLY = () => "apply -f " + join(box, "k8s/apps.yaml");

    test("o worker para antes do apply e so sobe depois de a API (e das migrations dela) assentar", () => {
      const { calls } = deploy({ target: webChange });
      const stop = at(calls, "scale deployment/worker --replicas=0");
      const apply = at(calls, APPLY());
      const apiReady = at(calls, "rollout status deployment/api");
      const start = at(calls, "scale deployment/worker --replicas=1");
      const workerReady = at(calls, "rollout status deployment/worker");
      assert.ok(stop >= 0, "o worker e parado");
      assert.ok(stop < at(calls, "get pods -l app=worker -o name"), "espera os pods do worker sairem");
      assert.ok(at(calls, "get pods -l app=worker -o name") < apply, "o apply (que migra) so vem depois de o worker sair");
      assert.ok(apply < apiReady && apiReady < start && start < workerReady, "api assenta, depois o worker sobe e assenta");
      assert.equal(calls.filter((call) => call.includes("scale deployment/worker")).length, 2);
      // O worker nunca e reiniciado a espera das migrations: nenhum rollout restart, e o unico `scale` para cima vem depois da API.
      assert.ok(!calls.some((call) => call.includes("rollout restart")));
    });

    test("o worker so e subido com a API pronta, tambem antes do auth e do web (um worker caido nao trava a API, mas o contrario sim)", () => {
      const { calls } = deploy({ target: webChange });
      assert.ok(at(calls, "rollout status deployment/worker") < at(calls, "rollout status deployment/auth"));
    });

    test("o worker que ainda tem pod ao parar: o deploy espera, e so aplica quando saiu", () => {
      const { calls } = deploy({ target: webChange, workerPodsLeft: 2 });
      assert.equal(calls.filter((call) => call === "kubectl -n braid get pods -l app=worker -o name").length, 3);
      assert.ok(at(calls, APPLY()) > calls.map((call, index) => (call === "kubectl -n braid get pods -l app=worker -o name" ? index : -1)).at(-1));
    });

    test("o worker que nao sai: o deploy para antes de aplicar, nada migra e a release nao e registrada", () => {
      const error = failure({ target: webChange, workerPodsLeft: "sempre" });
      assert.match(error, /O worker ainda tem pod/);
      assert.doesNotMatch(readFileSync(join(root, "calls.log"), "utf8"), /apply -f \S*apps\.yaml/);
      assert.equal(readFileSync(join(box, "release.env"), "utf8"), `export SHA=${base}\n`);
    });

    test("a primeira release com o worker separado: nao ha o que parar, e o worker so sobe depois da API", () => {
      const { calls } = deploy({ target: webChange, worker: "ausente" });
      assert.ok(!calls.some((call) => call.includes("scale deployment/worker --replicas=0")));
      assert.ok(at(calls, APPLY()) < at(calls, "rollout status deployment/api"));
      assert.ok(at(calls, "rollout status deployment/api") < at(calls, "scale deployment/worker --replicas=1"));
    });

    test("o worker e o unico pod que nao pode abrir a porta da API: a prova vale tambem para ele", () => {
      deploy({ target: webChange });
      assert.match(readFileSync(join(root, "calls.log"), "utf8"), /exec deploy\/worker -- node -e\s+const socket = require\("node:net"\)/);
      assert.throws(() => deploy({ target: webChange, apiPort: { worker: "ABERTA" } }));
      assert.equal(readFileSync(join(box, "release.env"), "utf8"), `export SHA=${base}\n`);
    });

    test("um kubectl que falha ao listar os pods do worker nao conta como \"sem pod\"", () => {
      assert.match(failure({ target: webChange, workerPodsLeft: "erro" }), /nao deu para listar os pods do worker/i);
      assert.doesNotMatch(readFileSync(join(root, "calls.log"), "utf8"), /apply -f \S*apps\.yaml/);
    });
  });

  test("so o web mudou: constroi o web e reaproveita os outros", () => {
    const result = deploy({ target: webChange });
    assert.deepEqual(built(result), ["web"]);
    assert.deepEqual(tagged(result), ["api", "auth", "mcp", "agent-box", "box-controller"]);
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

  test("nada que entre em imagem mudou: nao constroi nada e todo servico segue na imagem em uso (so o worker reinicia, como em toda release)", () => {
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

  test("force-rebuild all constroi todos", () => {
    assert.deepEqual(built(deploy({ target: docsChange, running: webChange, force: "all" })), SERVICES);
  });

  test("imagem ausente do k3s: constroi esse servico em vez de reaproveitar", () => {
    const result = deploy({ target: docsChange, running: webChange, k3sHas: SERVICES.filter((s) => s !== "mcp") });
    assert.deepEqual(built(result), ["mcp"]);
  });

  test("commit da imagem em uso fora do clone: constroi tudo", () => {
    assert.deepEqual(built(deploy({ target: docsChange, running: sha("f") })), SERVICES);
  });

  test("o web e construido como os outros: so o Dockerfile, sem segredo, argumento nem 1Password", () => {
    const build = deploy({ target: webChange }).calls.find((c) => c.startsWith("docker build") && c.includes("braid-web:"));
    assert.equal(build, `docker build -f apps/web/Dockerfile -t braid-web:${webChange} .`);
  });

  test("o endereco publico do web no manifesto sai do dominio da instalacao, como nos Ingress", () => {
    const { manifest } = deploy({ target: webChange });
    assert.match(manifest, /\{name: AUTH_WEB_APP_URL, value: https:\/\/web\.x\.test\}/);
    assert.doesNotMatch(manifest, /REPLACE_/);
  });

  test("os manifestos dos computadores saem do checkout, com a versao certa de cada imagem, depois de as duas irem ao cluster", () => {
    const result = deploy({ target: boxChange, running: docsChange });

    assert.deepEqual(built(result), ["agent-box"]);
    assert.equal(imageOf(result, "agent-box"), boxChange, "imagem nova do computador");
    assert.equal(imageOf(result, "box-controller"), docsChange, "o controlador reaproveita a dele");
    assert.equal(imageOf(result, "auth"), docsChange, "o auth nao muda nesta release");
    assert.doesNotMatch(result.boxes, /REPLACE_SHA/);
    const save = result.calls.find((c) => c.startsWith("docker save"));
    for (const service of SERVICES) assert.ok(save.includes(`braid-${service}:${boxChange}`), service);
    const at = (part) => result.calls.findIndex((c) => c.includes(part));
    assert.ok(at("images import") < at("apply -f " + join(box, "k8s/box-controller.yaml")), "importa antes de aplicar");
    assert.ok(at("rollout status deployment/box-controller") > 0, "espera o controlador");
    assert.doesNotMatch(result.calls.join("\n"), /delete (-f|namespace|pvc|persistentvolumeclaim|deployment)/, "atualizar nunca apaga nada dos computadores");
  });

  test("primeira publicacao, sem controlador no cluster: constroi as duas imagens", () => {
    const result = deploy({ target: docsChange, running: webChange, firstRelease: true });

    assert.deepEqual(built(result), ["agent-box", "box-controller"]);
    assert.equal(imageOf(result, "agent-box"), docsChange);
    assert.equal(imageOf(result, "box-controller"), docsChange);
  });

  test("voltar a release anterior traz de volta as duas imagens", () => {
    const result = deploy({ target: docsChange, running: boxChange });

    assert.deepEqual(built(result), ["agent-box"]);
    assert.deepEqual(tagged(result).includes("box-controller"), true);
    assert.equal(imageOf(result, "agent-box"), docsChange);
    assert.equal(imageOf(result, "box-controller"), boxChange);
  });

  test("a limpeza preserva a imagem de qualquer computador, tambem a de quem dorme, alem da atual e da anterior", () => {
    const sleeping = sha("d");
    const orphan = sha("e");
    const result = deploy({
      target: docsChange,
      running: webChange,
      computers: [`braid-agent-box:${sleeping}`, `braid-agent-box:${webChange}`],
      extraImages: [`braid-agent-box:${sleeping}`, `braid-agent-box:${orphan}`, `braid-web:${sleeping}`],
    });

    const removed = removedBy(result);
    assert.ok(!removed.includes(`braid-agent-box:${sleeping}`), "a imagem de quem dorme fica");
    assert.ok(removed.includes(`braid-web:${sleeping}`), "a mesma tag em outra imagem sai");
    assert.ok(removed.includes(`braid-agent-box:${orphan}`), "a imagem que ninguem usa sai");
    assert.ok(removed.includes(`braid-agent-box:${STALE}`));
    assert.ok(result.calls.some((c) => c.includes("images rm") && c.includes(`braid-agent-box:${orphan}`)), "tambem no k3s");
    for (const tag of [webChange, docsChange]) assert.ok(!removed.includes(tag), "atual e anterior ficam");
  });

  test("sem conseguir listar os computadores, a limpeza nao apaga nenhuma imagem deles", () => {
    const result = deploy({ target: docsChange, running: webChange, computers: "FALHA" });

    assert.doesNotMatch(removedBy(result), /braid-agent-box:/);
    assert.ok(removedBy(result).includes(`braid-web:${STALE}`), "as outras seguem sendo limpas");
    assert.match(result.all, /::warning.*computadores/);
  });

  test("o controlador que nao sobe nao trava a release: avisa, mostra o diagnostico sem log e diz o nome da variavel, nunca o valor", () => {
    const result = deploy({
      target: docsChange,
      running: webChange,
      controller: { down: true, termination: "variaveis ausentes: AGENT_BOX_IMAGE, BOX_CONTROLLER_AUTH_JWKS_URL valor=s3gr3d0-que-nao-sai" },
    });

    assert.equal(readFileSync(join(box, "release.env"), "utf8"), `export SHA=${docsChange}\n`);
    assert.match(result.all, /::warning title=Controlador dos computadores fora do ar::.*AGENT_BOX_IMAGE BOX_CONTROLLER_AUTH_JWKS_URL/);
    assert.match(result.all, /Diagnostico do rollout de box-controller/);
    assert.doesNotMatch(result.all, /s3gr3d0/);
    assert.doesNotMatch(result.calls.join("\n"), /kubectl .*\blogs\b/);
    assert.ok(!result.calls.some((c) => c.includes("images rm")), "com um rollout por assentar o k3s nao e limpo");
    assert.match(result.out, /Deploy concluído/);
  });

  test("o apply dos manifestos dos computadores que falha tambem so avisa", () => {
    const result = deploy({ target: docsChange, running: webChange, controller: { applyFails: true } });

    assert.match(result.all, /::warning title=Controlador dos computadores fora do ar::/);
    assert.equal(readFileSync(join(box, "release.env"), "utf8"), `export SHA=${docsChange}\n`);
  });

  test("o proxy de saida sobe com a imagem do controlador, e a politica que abria a internet sai depois da nova (ADR 0084)", () => {
    const result = deploy({ target: docsChange, running: boxChange });
    const rendered = containersOfText(result.boxes);

    assert.equal(rendered["egress-proxy/egress-proxy"].image, rendered["box-controller/box-controller"].image);
    assert.match(result.boxes, /value: "registry\.npmjs\.org [^"]* auth\.x\.test"/, "o dominio entra na lista");
    const at = (part) => result.calls.findIndex((c) => c.includes(part));
    const applied = at("apply -f " + join(box, "k8s/box-controller.yaml"));
    const removed = at("-n braid-boxes delete networkpolicy boxes-egress-internet-only --ignore-not-found");
    assert.ok(applied >= 0 && removed > applied, "apaga a antiga depois de a nova existir: as politicas somam");
    assert.ok(at("-n braid-boxes rollout status deployment/egress-proxy") > applied, "espera o proxy");
  });

  test("o proxy que nao sobe nao trava a release: avisa, mostra o diagnostico e nao limpa o k3s", () => {
    const result = deploy({ target: docsChange, running: webChange, controller: { proxyDown: true } });

    assert.equal(readFileSync(join(box, "release.env"), "utf8"), `export SHA=${docsChange}\n`);
    assert.match(result.all, /::warning title=Proxy de saida dos computadores fora do ar::/);
    assert.match(result.all, /Diagnostico do rollout de egress-proxy/);
    assert.ok(result.calls.some((c) => c.includes("-n braid-boxes get pods -l app=egress-proxy")), "o diagnostico olha o namespace dos boxes");
    assert.ok(!result.calls.some((c) => c.includes("images rm")));
  });

  test("os enderecos do proprio no saem da internet que o computador alcanca (a API do Kubernetes nao e publica para ele)", () => {
    const egress = (result) => result.boxes.match(/except: \[([^\]]*)\]/)[1].split(",").map((part) => part.trim());

    const withPublicIp = deploy({ target: docsChange, running: webChange, nodeIps: "203.0.113.7 fe80::1 203.0.113.7" });
    assert.ok(egress(withPublicIp).includes("203.0.113.7/32"));
    assert.ok(egress(withPublicIp).includes("10.0.0.0/8"), "as faixas privadas continuam fora");
    assert.equal(egress(withPublicIp).filter((entry) => entry.includes(":")).length, 0, "so IPv4");
  });
});
