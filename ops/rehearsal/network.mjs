#!/usr/bin/env node
// Ensaio da rede do app num k3s descartavel (#551, ADR 0086). Constroi as imagens de verdade (api, worker, web, auth, mcp e
// controlador), sobe o cluster com o Traefik, aplica primeiro os manifestos do commit anterior ao mapa e depois os de agora, na
// ordem do deploy-release.sh, e prova o que sobe, o que passa e o que nao alcanca nada. Os manifestos, o passo do deploy, a
// checagem `expect_api_port`, o backup, a restauracao e a volta dos bancos sao os arquivos de `ops/production`, como estao (so
// `/opt/braid` vira uma pasta do ensaio e o `kubectl` fala com este cluster). O computador das pessoas e de mentira (so atende a
// porta, a saude e a tela; o box de verdade e a saida dele sao o ensaio box-egress.mjs); o modelo do worker tem chave de mentira.
// Precisa de Docker com conteiner privilegiado, `openssl` e `git`, na raiz do checkout:
//
//   node ops/rehearsal/network.mjs [--antes <commit com os manifestos que estao no cluster>] [--manter]
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createRehearsal, docker, IDLE, nodeWorkload, probe, probeUntil, proveNetworkPolicyEnforced, sleep, startCluster } from "./k3s.mjs";

const ROOT = resolve(import.meta.dirname, "../..");
process.chdir(ROOT);
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const argument = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined);
const SHA = git("rev-parse", "HEAD");
// O commit que o cluster tem: o anterior ao que criou o mapa.
const added = git("log", "--format=%H", "--diff-filter=A", "--", "ops/production/network-policies.template.yaml").split("\n").pop();
const BEFORE = argument("--antes") ?? (added ? git("rev-parse", `${added}^`) : SHA);
const DOMAIN = "ensaio.test";
const SERVICES = ["api", "auth", "mcp", "web", "agent-box", "box-controller"];
const EMAIL = "ensaio@example.com";

let failed = 0;
const check = (ok, what, evidence = "") => {
  console.log(`  ${ok ? "ok   " : "FALHA"}  ${what}${evidence ? `\n           ${String(evidence).trim().split("\n").join("\n           ")}` : ""}`);
  if (!ok) failed++;
};
const title = (text) => console.log(`\n== ${text} (${new Date().toISOString().slice(11, 19)})`);

const rehearsal = createRehearsal("ensaio-rede");
const file = (name, content) => {
  const path = join(rehearsal.folder, name);
  mkdirSync(resolve(path, ".."), { recursive: true });
  writeFileSync(path, content);
  return path;
};

try {
  console.log(`release ${SHA.slice(0, 9)} sobre o cluster de ${BEFORE.slice(0, 9)}`);
  title("Imagens de verdade, do checkout");
  const tagged = (service) => `braid-${service}:${SHA}`;
  const tag = (image, service) => {
    if (spawnSync("docker", ["image", "inspect", tagged(service)], { stdio: "ignore" }).status === 0) throw new Error(`${tagged(service)} ja existe aqui: nao e deste ensaio`);
    rehearsal.defer(() => docker(["rmi", tagged(service)], { stdio: "ignore" }));
    docker(["tag", image, tagged(service)]);
  };
  for (const service of ["api", "auth", "mcp", "web", "box-controller"]) tag(rehearsal.build(`braid-${service}`, ["-f", `apps/${service}/Dockerfile`]), service);
  // O computador de mentira: a saude, a tela (o aperto de mao do WebSocket e um quadro) e mais nada.
  file(
    "box/box.cjs",
    `const { createHash } = require("node:crypto");
const server = require("node:http").createServer((request, response) => { response.setHeader("content-type", "application/json"); response.end('{"status":"ok","screen":"ready"}'); });
server.on("upgrade", (request, socket) => {
  console.log("tela " + request.url);
  const accept = createHash("sha1").update(request.headers["sec-websocket-key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
  socket.write("HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\nSec-WebSocket-Accept: " + accept + "\\r\\nSec-WebSocket-Protocol: binary\\r\\n\\r\\n");
  socket.write(Buffer.concat([Buffer.from([0x82, 12]), Buffer.from("RFB 003.008\\n")]));
  socket.on("error", () => {});
});
server.listen(3800);
`,
  );
  file("box/Dockerfile", `FROM ${tagged("box-controller")}\nCOPY --chmod=644 box.cjs /box.cjs\nENTRYPOINT ["node", "/box.cjs"]\nCMD []\n`);
  tag(rehearsal.build("braid-agent-box-ensaio", [], join(rehearsal.folder, "box")), "agent-box");

  title("Cluster com o Traefik");
  const cluster = await startCluster(rehearsal, { traefik: true });
  await cluster.importImages(SERVICES.map(tagged));
  console.log(`  ${cluster.kubectl(["version"]).split("\n").join(" | ")}`);
  const control = await proveNetworkPolicyEnforced(cluster, tagged("box-controller"));
  check(true, `o controlador de NetworkPolicy deste cluster bloqueia (sem regra ${control.before}, com a regra ${control.after})`);

  // --- o que o deploy-release.sh faz com os manifestos ------------------------------------------------------------------------
  const nodes = cluster.nodeAddresses();
  const render = (ref, path) => {
    let text = ref ? git("show", `${ref}:${path}`) : readFileSync(path, "utf8");
    for (const service of SERVICES) text = text.replaceAll(`braid-${service}:REPLACE_SHA`, tagged(service));
    return `${text.replaceAll("REPLACE_SHA", SHA).replaceAll("REPLACE_DOMAIN", DOMAIN)}\n`;
  };
  const boxes = (ref) => render(ref, "ops/production/box-controller.yaml").replace("except: [", `except: [${nodes.map((address) => `${address}/32, `).join("")}`);
  const shimPath = `${cluster.kubectlShim()}:${process.env.PATH}`;
  const bash = (script, env = {}) => spawnSync("bash", ["-c", script], { encoding: "utf8", env: { ...process.env, PATH: shimPath, ...env }, maxBuffer: 64 * 1024 * 1024 });
  const deployScript = readFileSync("ops/production/deploy-release.sh", "utf8");
  const piece = (pattern) => {
    const found = deployScript.match(pattern);
    if (!found) throw new Error(`o deploy-release.sh mudou: ${pattern} nao casa`);
    return found[1] ?? found[0];
  };

  title("O cluster de antes: os manifestos do commit anterior");
  const vault = JSON.parse(docker(["run", "--rm", tagged("api"), "node", "-e", 'console.log(JSON.stringify(require("/app/packages/vault/dist/keygen.js").generateVaultKeyPair(1)))']));
  const secretKey = randomBytes(32).toString("base64url");
  cluster.apply(`apiVersion: v1
kind: Namespace
metadata: {name: braid}
---
apiVersion: v1
kind: Secret
metadata: {name: auth-secrets, namespace: braid}
stringData: {AUTH_KEY_ENCRYPTION_KEY: "${secretKey}"}
---
apiVersion: v1
kind: Secret
metadata: {name: worker-secrets, namespace: braid}
stringData: {VAULT_PRIVATE_KEY: "${vault.privateKey}", FREE_MODEL_API_KEY: chave-de-ensaio}
---
apiVersion: v1
kind: ConfigMap
metadata: {name: api-config, namespace: braid}
data: {VAULT_PUBLIC_KEY: "${vault.publicKey}"}
---
apiVersion: v1
kind: Namespace
metadata: {name: edge}
---
${nodeWorkload("edge", "cloudflared", tagged("box-controller"), IDLE)}`);
  const ingresses = render(undefined, "ops/production/ingress.template.yaml");
  cluster.apply(render(BEFORE, "ops/production/apps.template.yaml"));
  cluster.apply(ingresses);
  const rollout = (deployments) => {
    for (const deployment of deployments) cluster.rollout("braid", deployment);
  };
  rollout(["api"]);
  cluster.kubectl(["-n", "braid", "scale", "deployment/worker", "--replicas=1"]);
  rollout(["worker", "auth", "web", "mcp"]);
  cluster.apply(boxes(BEFORE));
  rollout(["box-controller"]);
  cluster.apply(nodeWorkload("braid", "estranho", tagged("box-controller"), IDLE));
  rollout(["estranho"]);
  cluster.rollout("edge", "cloudflared");

  // --- quem usa o app: pelo Traefik, como o cloudflared ----------------------------------------------------------------------
  const HTTP = `const spec = JSON.parse(process.argv[1]);
const out = (value) => { console.log(JSON.stringify(value)); process.exit(0); };
const request = require("node:http").request({ host: "traefik.kube-system.svc.cluster.local", port: 80, method: spec.method, path: spec.path, headers: { host: spec.host, ...spec.headers, ...(spec.body ? { "content-length": Buffer.byteLength(spec.body) } : {}) } }, (response) => {
  let body = "";
  response.on("data", (chunk) => (body += chunk));
  response.on("end", () => out({ status: response.statusCode, headers: response.headers, body: body.slice(0, 40000) }));
});
request.on("upgrade", (response, socket, head) => {
  let body = head.toString("latin1");
  socket.on("data", (chunk) => (body += chunk.toString("latin1")));
  setTimeout(() => out({ status: response.statusCode, headers: response.headers, body }), 1500);
});
request.setTimeout(20000, () => out({ status: 0, headers: {}, body: "tempo esgotado" }));
request.on("error", (error) => out({ status: 0, headers: {}, body: error.message }));
request.end(spec.body);`;
  const http = (host, path, { method = "GET", headers = {}, body } = {}) => {
    const spec = { host: `${host}.${DOMAIN}`, path, method, headers, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) };
    const result = cluster.exec("edge", "cloudflared", ["node", "-e", HTTP, JSON.stringify(spec)]);
    if (result.status !== 0) return { status: 0, headers: {}, body: result.stderr };
    return JSON.parse(result.stdout);
  };
  const cookies = (response) => Object.fromEntries([response.headers["set-cookie"] ?? []].flat().map((line) => line.split(";")[0].split("=")).map(([name, ...value]) => [name, value.join("=")]));
  const fromWeb = { origin: `https://web.${DOMAIN}`, "content-type": "application/json" };
  const session = { password: randomBytes(18).toString("base64url"), jar: {}, key: "", userId: "" };
  const cookieHeader = () => Object.entries(session.jar).map(([name, value]) => `${name}=${value}`).join("; ");
  const web = (path, { method = "GET", body, headers = {} } = {}) =>
    http("web", path, { method, body, headers: { ...(method === "GET" ? {} : fromWeb), cookie: cookieHeader(), ...headers } });
  const logIn = () => {
    const login = http("web", "/api/session/login", { method: "POST", headers: fromWeb, body: { email: EMAIL, password: session.password } });
    session.jar = cookies(login);
    return login;
  };
  const mcp = (method, params, headers = {}) => {
    const response = http("api", "/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${session.key}`, ...headers },
      body: { jsonrpc: "2.0", id: 1, method, params },
    });
    const data = response.body.match(/^data: (.*)$/m)?.[1] ?? response.body;
    return { ...response, data };
  };
  const tokenCheck = piece(/WORKER_TOKEN_CHECK='\n([\s\S]*?)\n'\n/);

  title("A pessoa: convite, senha e login pelo web");
  const invite = cluster.exec("braid", "auth", ["node", "apps/auth/dist/cli/bootstrap-admin.cli.js", "--email", EMAIL, "--name", "Ensaio"]);
  session.userId = invite.stdout.match(/^userId=(\S+)$/m)?.[1];
  const token = invite.stdout.match(/#token=(\S+)$/m)?.[1];
  check(Boolean(session.userId && token), "o administrador do ensaio foi criado", invite.stderr);
  const accepted = http("web", "/api/session/invite/accept", { method: "POST", headers: fromWeb, body: { token: decodeURIComponent(token), password: session.password } });
  check(accepted.status < 300, `o convite foi aceito pelo web (${accepted.status})`, accepted.status < 300 ? "" : accepted.body);

  /** Tudo o que a pessoa e os servicos fazem; o mesmo antes, depois e na volta. */
  const useTheApp = async (moment) => {
    const login = logIn();
    check(login.status === 200, `[${moment}] login pelo web → auth: ${login.status}`, login.status === 200 ? "" : login.body);
    const me = web("/api/session");
    check(me.status === 200 && me.body.includes(session.userId), `[${moment}] a sessao e a da pessoa: ${me.status}`);
    const tasks = web("/api/tasks");
    check(tasks.status === 200, `[${moment}] web → auth → API: GET /api/tasks ${tasks.status}`, tasks.status === 200 ? "" : tasks.body);
    const direct = http("api", "/api/tasks", { headers: { authorization: `Bearer ${session.jar.braid_access}` } });
    const anonymous = http("api", "/api/tasks");
    check(direct.status === 200 && anonymous.status === 401, `[${moment}] api.${DOMAIN}: com sessao ${direct.status}, sem sessao ${anonymous.status}`);
    if (!session.key) {
      const created = web("/api/session/access-keys", { method: "POST", body: { name: "ensaio" } });
      session.key = created.body.match(/bak_[A-Za-z0-9_-]+/)?.[0] ?? "";
      check(Boolean(session.key), `[${moment}] a chave de acesso foi criada pelo web: ${created.status}`, session.key ? "" : created.body);
    }
    const hello = mcp("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "ensaio", version: "1" } });
    const called = mcp("tools/call", { name: "list_projects", arguments: {} });
    check(hello.status === 200 && called.status === 200 && !/"isError":true|"error"/.test(called.data), `[${moment}] MCP com a chave de acesso (auth → mcp → auth → API): initialize ${hello.status}, list_projects ${called.status}`, called.data.slice(0, 300));
    const jwks = cluster.exec("braid", "worker", ["node", "-e", 'fetch(process.env.AUTH_SERVICE_URL + "/.well-known/jwks.json").then((r) => console.log(r.status), (e) => console.log(String(e.cause ?? e)))']);
    const issued = cluster.exec("braid", "worker", ["node", "-e", tokenCheck, session.userId]);
    check(jwks.stdout.trim() === "200" && issued.stdout.trim() === "OK", `[${moment}] o worker le as chaves do auth (${jwks.stdout.trim()}) e recebe o token por execucao (${issued.stdout.trim()})`);
    const request = web("/api/requests", { method: "POST", body: { userId: session.userId, text: "ensaio da rede" } });
    const requestId = request.body.match(/"requestId":"([^"]+)"/)?.[1];
    let state = "";
    for (let attempt = 0; requestId && attempt < 30; attempt++) {
      state = web(`/api/requests/${requestId}`).body.match(/"status":"([^"]+)"/)?.[1] ?? "";
      if (state && !["queued", "pending"].includes(state)) break;
      await sleep(2000);
    }
    check(Boolean(requestId) && Boolean(state) && !["queued", "pending"].includes(state), `[${moment}] o worker pegou o pedido da fila: POST ${request.status}, estado ${state || "nenhum"}`, requestId ? "" : request.body);
    const wake = http("web", "/api/computer/wake", { method: "POST", headers: { ...fromWeb, cookie: cookieHeader() }, body: {} });
    let ready = "";
    for (let attempt = 0; attempt < 60; attempt++) {
      ready = web("/api/computer/screen").body;
      if (ready.includes('"ready"')) break;
      await sleep(2000);
    }
    check(ready.includes('"ready"'), `[${moment}] o computador da pessoa ligou (auth → controlador → Kubernetes; wake ${wake.status}) e a API chega a ele`, ready);
    const ticket = web("/api/computer/screen-ticket", { method: "POST", body: {} });
    const value = ticket.body.match(/"ticket":"([^"]+)"/)?.[1];
    const screen = http("web", "/api/computer/screen", {
      headers: {
        connection: "Upgrade",
        upgrade: "websocket",
        origin: fromWeb.origin,
        "sec-websocket-key": randomBytes(16).toString("base64"),
        "sec-websocket-version": "13",
        "sec-websocket-protocol": `binary, bilhete.${value}`,
        cookie: Object.entries({ ...session.jar, ...cookies(ticket) }).map(([name, v]) => `${name}=${v}`).join("; "),
      },
    });
    check(screen.status === 101 && screen.body.includes("RFB 003.008"), `[${moment}] a tela pelo web → auth → API → computador: bilhete ${ticket.status}, WebSocket ${screen.status}`);
  };

  title("Antes do mapa: o app funciona");
  await useTheApp("antes");

  // --- os blocos da rede -------------------------------------------------------------------------------------------------------
  const service = (namespace, name) => cluster.kubectl(["-n", namespace, "get", "svc", name, "-o", "jsonpath={.spec.clusterIP}"]);
  const node = nodes[0];
  const boxName = cluster.kubectl(["-n", "braid-boxes", "get", "svc", "-o", "jsonpath={.items[*].metadata.name}"]).split(/\s+/).find((name) => name.startsWith("box-"));
  const address = () => ({
    auth: service("braid", "auth"),
    api: service("braid", "api"),
    mcp: service("braid", "mcp"),
    web: service("braid", "web"),
    "auth-internal": service("braid", "auth-internal"),
    "box-controller": service("braid", "box-controller"),
    box: service("braid-boxes", boxName),
    dns: service("kube-system", "kube-dns"),
    traefik: service("kube-system", "traefik"),
    no: node,
    internet: "1.1.1.1",
  });
  const at = address();
  const target = (name) => {
    const [host, port] = name.split(":");
    return [at[host] ?? host, Number(port)];
  };
  // [de onde, alvo]: nenhum pod estranho alcanca nada, e um pod do app nao alcanca o que o mapa nao diz.
  const BLOCKED = [
    ...["auth:3002", "api:3001", "mcp:3003", "auth-internal:3700", "web:3000", "box-controller:3810", "box:3800", "traefik:80", "internet:443", "dns:53", "no:6443", "no:10250"].map((name) => [["braid", "estranho"], name]),
    ...["auth:3002", "api:3001", "mcp:3003", "auth-internal:3700", "web:3000", "box-controller:3810", "box:3800"].map((name) => [["edge", "cloudflared"], name]),
    ...[
      ["worker", "no:6443"], ["worker", "no:10250"], ["worker", "internet:80"], ["worker", "api:3001"], ["worker", "mcp:3003"],
      ["web", "no:6443"], ["web", "no:10250"], ["web", "internet:443"], ["web", "api:3001"], ["web", "box:3800"], ["web", "mcp:3003"],
      ["api", "no:6443"], ["api", "no:10250"], ["api", "mcp:3003"], ["api", "auth-internal:3700"],
      ["mcp", "api:3001"], ["mcp", "internet:443"], ["mcp", "no:6443"],
      ["auth", "no:10250"], ["box-controller", "internet:443"], ["box-controller", "no:10250"],
    ].map(([from, name]) => [["braid", from], name]),
  ];
  const OPEN = [
    ["edge", "cloudflared", "traefik:80"],
    ["braid", "auth", "internet:443"], ["braid", "auth", "api.pwnedpasswords.com:443"], ["braid", "auth", "api:3001"], ["braid", "auth", "mcp:3003"], ["braid", "auth", "box-controller:3810"], ["braid", "auth", "no:6443"],
    ["braid", "api", "auth:3002"], ["braid", "api", "box:3800"], ["braid", "api", "photon.komoot.io:443"],
    ["braid", "worker", "auth:3002"], ["braid", "worker", "auth-internal:3700"], ["braid", "worker", "box:3800"], ["braid", "worker", "openrouter.ai:443"],
    ["braid", "web", "auth:3002"], ["braid", "mcp", "auth:3002"],
    ["braid", "box-controller", "auth:3002"], ["braid", "box-controller", "kubernetes.default.svc.cluster.local:443"],
  ];
  const before = BLOCKED.map(([[namespace, deployment], name]) => probe(cluster, namespace, deployment, ...target(name)));
  const openBefore = BLOCKED.filter((_, index) => before[index] === "ABERTA").length;
  console.log(`  antes: ${openBefore} de ${BLOCKED.length} caminhos que o mapa nega estavam abertos`);

  title("O que cada pod escreve, ainda com a raiz gravavel (fora dos volumes)");
  const APPS = [["braid", "api"], ["braid", "worker"], ["braid", "web"], ["braid", "auth"], ["braid", "mcp"], ["braid", "box-controller"], ["braid-boxes", "egress-proxy"]];
  for (const [namespace, deployment] of APPS) {
    const writes = cluster.exec(namespace, deployment, ["sh", "-c", "find / -xdev -newer /etc/hostname -not -path '/proc/*' -not -path '/sys/*' -not -path '/dev/*' 2>/dev/null | head -30"]);
    console.log(`  ${deployment}: ${writes.stdout.trim().split("\n").filter(Boolean).join(" ") || "nada"}`);
  }

  // --- aplicar as regras com o app no ar -------------------------------------------------------------------------------------
  title("As regras novas sobre o app no ar, com a pessoa usando: nenhum pedido pode falhar");
  const rules = bash("source ops/production/network-policies.sh && render_network_policies");
  check(rules.status === 0, "network-policies.sh le os enderecos deste cluster", rules.stderr);
  const MONITOR = `const spec = JSON.parse(process.argv[1]);
const call = (host, path, method, headers, body) => new Promise((done) => {
  const request = require("node:http").request({ host: "traefik.kube-system.svc.cluster.local", port: 80, method, path, headers: { host, ...headers, ...(body ? { "content-length": Buffer.byteLength(body) } : {}) } }, (response) => { response.resume(); response.on("end", () => done(response.statusCode)); });
  request.setTimeout(5000, () => { request.destroy(); done(0); });
  request.on("error", () => done(0));
  request.end(body);
});
(async () => {
  const stop = Date.now() + spec.ms; let total = 0; const failures = [];
  while (Date.now() < stop) {
    const got = await Promise.all(spec.calls.map((c) => call(c.host, c.path, c.method, c.headers, c.body)));
    got.forEach((status, i) => { total++; if (status !== 200) failures.push(spec.calls[i].path + " " + status + " " + new Date().toISOString().slice(11, 23)); });
    await new Promise((r) => setTimeout(r, 200));
  }
  console.log(JSON.stringify({ total, failures: failures.slice(0, 20), count: failures.length }));
})();`;
  const calls = [
    { host: `web.${DOMAIN}`, path: "/api/tasks", method: "GET", headers: { cookie: cookieHeader() } },
    { host: `api.${DOMAIN}`, path: "/mcp", method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${session.key}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_projects", arguments: {} } }) },
    { host: `web.${DOMAIN}`, path: "/login", method: "GET", headers: {} },
  ];
  const watch = (ms) => {
    const child = spawn("docker", ["exec", cluster.name, "kubectl", "-n", "edge", "exec", "deploy/cloudflared", "--", "node", "-e", MONITOR, JSON.stringify({ ms, calls })]);
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    return new Promise((done) => child.on("close", () => done(JSON.parse(out || '{"total":0,"count":-1,"failures":[]}'))));
  };
  const applying = watch(45_000);
  await sleep(5000);
  cluster.apply(rules.stdout);
  await sleep(12_000);
  // De novo, do zero (todas saem e voltam), ainda com os pedidos passando.
  cluster.kubectl(["-n", "braid", "delete", "networkpolicy", "-l", "braid.dev/rede=mapa"]);
  cluster.apply(rules.stdout);
  const applied = await applying;
  check(applied.count === 0 && applied.total > 50, `${applied.total} pedidos durante a aplicacao (duas vezes), ${applied.count} falharam`, applied.failures.join("\n"));
  cluster.kubectl(["-n", "braid", "delete", "networkpolicy", "-l", "braid.dev/rede=mapa"]);

  title("A publicacao, na ordem do deploy-release.sh: manifestos, regras, fim das regras antigas, controlador");
  file("k8s/apps.yaml", render(undefined, "ops/production/apps.template.yaml"));
  file("k8s/network-policies.yaml", rules.stdout);
  cluster.kubectl(["-n", "braid", "scale", "deployment/worker", "--replicas=0"]);
  const step = piece(/\nkubectl apply -f \/opt\/braid\/k8s\/apps\.yaml\n[\s\S]*?(?=\n# Os Ingress)/).replaceAll(/-f \/opt\/braid\/k8s\/(\S+)/g, '-f - < "$K8S_DIR/$1"');
  const deployed = bash(`set -euo pipefail\n${step}`, { K8S_DIR: join(rehearsal.folder, "k8s") });
  check(deployed.status === 0, "o passo do deploy aplicou", `${deployed.stdout}${deployed.stderr}`);
  cluster.apply(ingresses);
  rollout(["api"]);
  cluster.kubectl(["-n", "braid", "scale", "deployment/worker", "--replicas=1"]);
  rollout(["worker", "auth", "web", "mcp"]);
  cluster.apply(boxes(undefined));
  cluster.kubectl(["-n", "braid-boxes", "delete", "networkpolicy", "boxes-egress-internet-only", "--ignore-not-found"]);
  cluster.rollout("braid-boxes", "egress-proxy");
  rollout(["box-controller"]);
  console.log(`  politicas em braid: ${cluster.kubectl(["-n", "braid", "get", "networkpolicy", "-o", "jsonpath={.items[*].metadata.name}"])}`);

  title("Depois: o app sobe, entra, conversa entre servicos e responde");
  await useTheApp("com o mapa");

  title("Nenhum pod fora do mapa alcanca nada, e cada um so o que o mapa diz");
  // Os enderecos podem ter mudado com os manifestos novos.
  Object.assign(at, address());
  for (let index = 0; index < BLOCKED.length; index++) {
    const [[namespace, deployment], name] = BLOCKED[index];
    const state = await probeUntil("FECHADA", cluster, namespace, deployment, ...target(name));
    check(state === "FECHADA", `${namespace}/${deployment} → ${name}: ${state} (antes ${before[index]})`);
  }
  for (const [namespace, deployment, name] of OPEN) {
    const state = await probeUntil("ABERTA", cluster, namespace, deployment, ...target(name));
    check(state === "ABERTA", `${namespace}/${deployment} → ${name}: ${state}`);
  }
  const resolves = cluster.exec("braid", "estranho", ["node", "-e", 'require("node:dns").lookup("auth.braid.svc.cluster.local", (e) => console.log(e ? e.code : "RESOLVEU"))']);
  check(resolves.stdout.trim() !== "RESOLVEU", `braid/estranho nao resolve nomes: ${resolves.stdout.trim()}`);

  title("A checagem expect_api_port do deploy");
  const apiPort = piece(/api_port_from\(\) \{[\s\S]*?\nexpect_api_port\(\) \{[\s\S]*?\n\}\n/);
  const expectations = bash(`set -euo pipefail\n${apiPort}\nfor pair in "auth ABERTA" "web FECHADA" "mcp FECHADA" "worker FECHADA"; do set -- $pair; expect_api_port "$1" "$2"; echo "$1 $2"; done`);
  check(expectations.status === 0, "a checagem passa como o deploy a chama", `${expectations.stdout}${expectations.stderr}`);
  const seen = (app) => bash(`${apiPort}\napi_port_from ${app}`).stdout.trim();
  const closed = seen("web");
  cluster.kubectl(["-n", "braid", "patch", "networkpolicy", "rede-web", "--type=json", "-p", '[{"op":"remove","path":"/spec/egress/0"}]']);
  await sleep(8000);
  const unresolved = seen("web");
  cluster.apply(rules.stdout);
  check(closed === "FECHADA" && unresolved === "SEM_DNS", `porta fechada: ${closed}; nome que nao resolve (web sem a regra do DNS): ${unresolved}`);

  title("Os conteineres: raiz so de leitura, sem reinicio, sem erro de escrita");
  for (const [namespace, deployment] of APPS) {
    const touch = cluster.exec(namespace, deployment, ["sh", "-c", "touch /prova 2>&1 || true"]);
    const logs = cluster.run(["-n", namespace, "logs", `deploy/${deployment}`, "--all-containers", "--tail=-1"]).stdout;
    const errors = logs.split("\n").filter((line) => /EROFS|[Rr]ead-only file system/.test(line));
    check(/Read-only file system/.test(touch.stdout) && errors.length === 0, `${deployment}: raiz so de leitura, ${errors.length} erros de escrita no log`, errors.slice(0, 3).join("\n"));
  }
  const restarts = cluster.kubectl(["get", "pods", "-A", "-o", 'jsonpath={range .items[*]}{.metadata.namespace}/{.metadata.name} {.status.containerStatuses[*].restartCount}{"\\n"}{end}']);
  const restarted = restarts.split("\n").filter((line) => /^(braid|ai-memory)/.test(line) && / [1-9]/.test(line));
  check(restarted.length === 0, "nenhum pod reiniciou", restarted.join("\n"));
  const limits = cluster.kubectl(["-n", "braid-boxes", "get", "deployment", boxName, "-o", "jsonpath={.spec.template.spec.containers[0].resources}"]);
  check(limits.includes('"ephemeral-storage":"5Gi"'), "o computador que o controlador criou tem teto de disco temporario", limits);

  title("ai-memory, aplicado a mao: raiz so de leitura e entrada so do Traefik");
  cluster.apply(`apiVersion: v1
kind: Namespace
metadata: {name: ai-memory}
---
apiVersion: v1
kind: Secret
metadata: {name: ai-memory-env, namespace: ai-memory}
stringData: {AI_MEMORY_AUTH_TOKEN: ${randomBytes(18).toString("base64url")}, ANTHROPIC_API_KEY: chave-de-ensaio}
`);
  cluster.apply(readFileSync("ops/production/ai-memory.yaml", "utf8"));
  cluster.rollout("ai-memory", "ai-memory", 600);
  let memory;
  for (let attempt = 0; attempt < 10; attempt++) {
    memory = http("ensaio", "/healthz", { headers: { host: "memory.braidapp.site" } });
    if (memory.status === 200) break;
    await sleep(3000);
  }
  const memoryAddress = service("ai-memory", "ai-memory");
  const denied = await probeUntil("FECHADA", cluster, "braid", "estranho", memoryAddress, 49374);
  const webDenied = probe(cluster, "braid", "web", memoryAddress, 49374);
  check(memory.status === 200 && denied === "FECHADA" && webDenied === "FECHADA", `ai-memory: pelo Traefik ${memory.status}, do pod estranho ${denied}, do web ${webDenied}`);
  const memoryRoot = cluster.exec("ai-memory", "ai-memory", ["sh", "-c", "touch /prova 2>&1 || true"]).stdout;
  check(/Read-only file system/.test(memoryRoot), "ai-memory: raiz so de leitura, e pronto", memoryRoot);

  title("Volta de versao com as regras aplicadas: rollout undo");
  const workloads = ["api", "auth", "web", "mcp", "worker"];
  cluster.kubectl(["-n", "braid", "scale", "deployment/worker", "--replicas=0"]);
  for (const deployment of workloads) cluster.kubectl(["-n", "braid", "rollout", "undo", `deployment/${deployment}`]);
  rollout(["api"]);
  cluster.kubectl(["-n", "braid", "scale", "deployment/worker", "--replicas=1"]);
  rollout(["auth", "web", "mcp", "worker"]);
  // Na revisao anterior a raiz era gravavel: e a prova de que voltou mesmo.
  const rootBack = cluster.exec("braid", "web", ["sh", "-c", "touch /tmp/a /app/prova 2>/dev/null; test -e /tmp/a && echo sim"]).stdout.trim();
  check(cluster.kubectl(["-n", "braid", "get", "deployment", "web", "-o", "jsonpath={.spec.template.spec.containers[0].securityContext.readOnlyRootFilesystem}"]) !== "true" && rootBack === "sim", "a revisao anterior esta no ar, com as regras de rede novas");
  await useTheApp("volta");

  // --- backup, volta dos bancos e restauracao, com as regras --------------------------------------------------------------------
  const BOX = join(rehearsal.folder, "opt-braid");
  const passphrase = randomBytes(24).toString("base64url");
  for (const folder of ["k8s", "bin", "private", "backups"]) mkdirSync(join(BOX, folder), { recursive: true });
  writeFileSync(join(BOX, "env.sh"), ":\n");
  writeFileSync(join(BOX, "release.env"), `export SHA=${SHA}\n`);
  for (const name of ["k3s-version.txt", "monitoring-version.txt"]) writeFileSync(join(BOX, name), "ensaio\n");
  writeFileSync(join(BOX, "private/backup-passphrase"), `${passphrase}\n`);
  chmodSync(join(BOX, "private/backup-passphrase"), 0o600);
  const script = (name) => {
    const path = join(BOX, "bin", name);
    writeFileSync(path, readFileSync(join("ops/production", name), "utf8").replaceAll("/opt/braid/src", ROOT).replaceAll("/opt/braid", BOX));
    return path;
  };
  // O que os roteiros carregam ou chamam na pasta onde estao, como em /opt/braid/bin.
  for (const name of ["backup-lib.sh", "backup.sh"]) script(name);
  const run = (name, args = [], env = {}) =>
    spawnSync("bash", [script(name), ...args], { encoding: "utf8", env: { ...process.env, PATH: shimPath, BACKUP_CHECK_IMAGE: tagged("api"), ...env }, maxBuffer: 64 * 1024 * 1024 });
  const lastStamp = () => readdirSync(join(BOX, "backups")).filter((name) => /^\d{8}T\d{6}Z$/.test(name)).sort().pop();
  const openBundle = () => {
    const stamp = lastStamp();
    const out = join(rehearsal.folder, `pacote-${stamp}`);
    mkdirSync(out, { recursive: true });
    const opened = run("restore-open.sh", [join(BOX, "backups", stamp), out]);
    if (opened.status !== 0) throw new Error(opened.stderr);
    return join(out, "backups", stamp);
  };
  const scale = (replicas, deployments) => {
    for (const deployment of deployments) cluster.kubectl(["-n", "braid", "scale", `deployment/${deployment}`, `--replicas=${replicas}`]);
  };
  const gone = async (deployments) => cluster.until("os pods sairem", () => cluster.kubectl(["-n", "braid", "get", "pods", "-l", `app in (${deployments.join(",")})`, "-o", "name"]) === "");

  title("Backup: com o app no ar (exec) e com a API fora (pod auxiliar sem rede)");
  // Uma pagina da memoria e um registro de sessao, para saber depois que voltaram.
  const inMemory = (command) => cluster.exec("ai-memory", "ai-memory", ["sh", "-c", command]).stdout.trim();
  inMemory("mkdir -p /data/wiki /data/raw && echo pagina-do-ensaio > /data/wiki/ensaio.md && echo registro-do-ensaio > /data/raw/ensaio.txt");
  const outside = join(rehearsal.folder, "fora-da-vps");
  mkdirSync(outside);
  const live = run("backup-daily.sh", [], { BACKUP_OFFSITE_DIR: outside });
  check(live.status === 0 && /iguais as da origem/.test(live.stdout), "rotina diaria com o app no ar: pacote conferido por ela mesma", `${live.stdout.trim().split("\n").slice(-9).join("\n")}\n${live.status === 0 ? "" : live.stderr.slice(-600)}`);
  check(existsSync(join(outside, lastStamp() ?? "", "bundle.tar.gz.enc.hmac")), "a copia de fora chegou, com a assinatura");
  const rehearsed = run("restore-check.sh", [join(outside, lastStamp())], { RESTORE_CHECK_IMAGE: tagged("api") });
  check(rehearsed.status === 0, "restore-check.sh sobre a copia de fora", rehearsed.status === 0 ? "" : rehearsed.stderr.slice(-600));
  await sleep(1100);
  scale(0, ["worker", "api"]);
  await gone(["worker", "api"]);
  cluster.kubectl(["-n", "ai-memory", "scale", "deployment/ai-memory", "--replicas=0"]);
  await cluster.until("o pod do ai-memory sair", () => cluster.kubectl(["-n", "ai-memory", "get", "pods", "-l", "app=ai-memory", "-o", "name"]) === "");
  const helper = run("backup.sh");
  check(helper.status === 0 && helper.stderr.includes("copiando o volume por um pod auxiliar"), "backup pelo pod auxiliar, com as regras aplicadas", helper.stderr.slice(-600));

  title("Volta dos bancos (rollback-data.sh), com os pods auxiliares sem rede");
  const banks = openBundle();
  scale(0, ["auth"]);
  await gone(["auth"]);
  const rolled = run("rollback-data.sh", [banks, SHA], { BRAID_SRC: ROOT });
  check(rolled.status === 0, "rollback-data.sh", `${rolled.stdout.trim().split("\n").slice(-4).join("\n")}\n${rolled.status === 0 ? "" : rolled.stderr.slice(-600)}`);
  scale(1, ["api"]);
  rollout(["api"]);
  scale(1, ["auth", "worker"]);
  rollout(["auth", "worker"]);
  const after = logIn();
  check(after.status === 200, `login depois da volta dos bancos: ${after.status}`);

  title("Restauracao num namespace sem o app (restore-data.sh): a rede entra antes dos volumes");
  cluster.kubectl(["-n", "ai-memory", "delete", "deployment", "ai-memory"]);
  cluster.kubectl(["-n", "ai-memory", "delete", "pvc", "ai-memory-data"]);
  cluster.kubectl(["-n", "braid", "delete", "deployment", ...workloads, "estranho", "box-controller"]);
  cluster.kubectl(["-n", "braid", "delete", "pvc", "api-data", "auth-data"]);
  cluster.kubectl(["-n", "braid", "delete", "networkpolicy", "--all"]);
  const restored = run("restore-data.sh", [banks], { RESTORE_TEMPLATE: join(ROOT, "ops/production/apps.template.yaml") });
  check(restored.status === 0, "restore-data.sh", `${restored.stdout.trim().split("\n").slice(-6).join("\n")}\n${restored.status === 0 ? "" : restored.stderr.slice(-600)}`);
  cluster.apply(render(undefined, "ops/production/apps.template.yaml"));
  rollout(["api"]);
  scale(1, ["worker"]);
  rollout(["worker", "auth", "web", "mcp"]);
  let back;
  for (let attempt = 0; attempt < 10; attempt++) {
    back = logIn();
    if (back.status === 200) break;
    await sleep(3000);
  }
  check(back.status === 200 && web("/api/tasks").status === 200, `com os bancos restaurados a pessoa entra com a mesma senha: ${back.status}`);

  cluster.apply(readFileSync("ops/production/ai-memory.yaml", "utf8"));
  cluster.rollout("ai-memory", "ai-memory", 600);
  const remembered = inMemory("cat /data/wiki/ensaio.md /data/raw/ensaio.txt");
  check(remembered === "pagina-do-ensaio\nregistro-do-ensaio", "o ai-memory sobe com a memoria restaurada", remembered);
  const repeated = run("restore-data.sh", [banks], { RESTORE_TEMPLATE: join(ROOT, "ops/production/apps.template.yaml") });
  check(repeated.status !== 0 && repeated.stderr.includes("so para um cluster novo"), "com o app no ar, restore-data.sh recusa");

  if (process.argv.includes("--manter")) {
    console.log(`\ncluster mantido: docker exec -it ${cluster.name} sh   (Ctrl+C limpa)`);
    await new Promise(() => {});
  }
} catch (error) {
  console.error(error);
  failed++;
} finally {
  rehearsal.cleanup();
}
console.log(`\n${failed === 0 ? "Ensaio da rede: passou." : `Ensaio da rede: FALHOU (${failed}).`}`);
process.exit(failed === 0 ? 0 : 1);
