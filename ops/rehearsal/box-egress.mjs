#!/usr/bin/env node
// Ensaio da saida dos computadores num k3s descartavel (#543, ADR 0084): constroi as imagens do box e do controlador, aplica o
// `ops/production/box-controller.yaml` de verdade, roda o `ops/production/check-computers.sh` como ele esta e usa o computador
// pelas ferramentas dele. O auth, a API, o MCP, a web e o worker sao de mentira (so o que a rede e a credencial precisam); o
// registro do npm, o PyPI e o GitHub sao os de verdade. Precisa de Docker e do `@repo/runtime` compilado
// (`pnpm turbo run build --filter=@repo/runtime`), na raiz do checkout:
//
//   node ops/rehearsal/box-egress.mjs [--antes <box-controller.yaml que esta no cluster>]
//
// Com `--antes`, as regras de rede do arquivo antigo ficam no cluster junto com as novas, como numa atualizacao, e o ensaio
// prova que o passo do deploy-release.sh que as apaga e necessario.
//
// Duas coisas diferem da producao: o "auth publico" e um conteiner numa faixa que parece publica, com uma CA de teste que a
// imagem do box do ensaio passa a confiar (`NODE_EXTRA_CA_CERTS`), e a lista ganha um nome que resolve para um endereco interno.
import { spawnSync } from "node:child_process";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { createRehearsal, IDLE, listener, nodeWorkload, probe, probeUntil, proveNetworkPolicyEnforced, sleep, startCluster } from "./k3s.mjs";

const require = createRequire(import.meta.url);
const { userBoxId, userBoxUrl } = require("../../packages/runtime/dist/user-box.js");

const DOMAIN = "ensaio.test";
const AUTH_HOST = `auth.${DOMAIN}`;
/** Um nome da lista que resolve para dentro do cluster (o Service da API do Kubernetes). */
const INTERNAL_NAME = `interno.${DOMAIN}`;
/** Uma faixa que o proxy trata como internet e que so existe na ponte do Docker. */
const SUBNET = "11.98.97.0/24";
const PUBLIC_AUTH = "11.98.97.10";
const previous = process.argv[2] === "--antes" ? readFileSync(process.argv[3], "utf8") : undefined;

let failed = 0;
const check = (ok, what, evidence = "") => {
  console.log(`  ${ok ? "ok   " : "FALHA"}  ${what}${evidence ? `\n           ${evidence.trim().split("\n").join("\n           ")}` : ""}`);
  if (!ok) failed++;
};
const title = (text) => console.log(`\n== ${text} (${new Date().toISOString().slice(11, 19)})`);

// --- o auth de mentira: as duas chaves que ele assina e o JWKS -------------------------------------------------------------------
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const JWKS = JSON.stringify({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "ensaio" }] });
const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const signed = (typ, claims, seconds, key = privateKey) => {
  const now = Math.floor(Date.now() / 1000);
  const input = `${part({ alg: "EdDSA", typ, kid: "ensaio" })}.${part({ ...claims, iat: now, exp: now + seconds, jti: randomUUID() })}`;
  return `${input}.${sign(null, Buffer.from(input), key).toString("base64url")}`;
};
const boxRequest = (userId, op) => signed("box-request+jwt", { sub: userId, op, aud: "box-controller" }, 60);
const runToken = (userId, key) => signed("run+jwt", { sub: userId, run: "ensaio", role: "coder", prj: "ensaio", aud: "computer" }, 3600, key);
const serveJwks = `(request, response) => { response.setHeader("content-type", "application/json"); response.end(require("node:fs").readFileSync("/tls/jwks.json", "utf8")); }`;

const rehearsal = createRehearsal("ensaio-box");
const file = (name, content) => {
  const path = join(rehearsal.folder, name);
  writeFileSync(path, content);
  return path;
};

try {
  title("Imagens");
  const openssl = (...args) => {
    const result = spawnSync("openssl", args, { cwd: rehearsal.folder, encoding: "utf8" });
    if (result.status !== 0) throw new Error(result.stderr);
  };
  openssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=CA do ensaio", "-keyout", "ca.key", "-out", "ca.pem");
  openssl("req", "-newkey", "rsa:2048", "-nodes", "-subj", `/CN=${AUTH_HOST}`, "-keyout", "auth.key", "-out", "auth.csr");
  file("auth.ext", `subjectAltName=DNS:${AUTH_HOST}\nbasicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\n`);
  openssl("x509", "-req", "-in", "auth.csr", "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial", "-days", "2", "-extfile", "auth.ext", "-out", "auth.pem");

  const controllerImage = rehearsal.build("braid-box-controller", ["-f", "apps/box-controller/Dockerfile"]);
  const productBox = rehearsal.build("braid-agent-box", ["-f", "apps/agent-box/Dockerfile"]);
  file("Dockerfile", `FROM ${productBox}\nCOPY --chmod=644 ca.pem /etc/ensaio-ca.pem\nENV NODE_EXTRA_CA_CERTS=/etc/ensaio-ca.pem\n`);
  const boxImage = rehearsal.build("braid-agent-box-ensaio", [], rehearsal.folder);
  console.log(`  ${controllerImage}\n  ${boxImage}`);

  title("Cluster");
  const cluster = await startCluster(rehearsal);
  await cluster.importImages([controllerImage, boxImage]);
  console.log(`  ${cluster.kubectl(["version"]).split("\n").join(" | ")}`);

  title("Controle negativo: o controlador de NetworkPolicy deste cluster bloqueia");
  const control = await proveNetworkPolicyEnforced(cluster, controllerImage);
  check(true, `sem regra ${control.before}, com a regra ${control.after}`);

  title("A internet de mentira do auth publico e o DNS dela");
  file("jwks.json", JWKS);
  const network = rehearsal.network("publica", ["--subnet", SUBNET]);
  const tls = `require("node:https").createServer({ key: require("node:fs").readFileSync("/tls/auth.key"), cert: require("node:fs").readFileSync("/tls/auth.pem") }, ${serveJwks}).listen(443, "0.0.0.0")`;
  spawnSync("chmod", ["-R", "a+rX", rehearsal.folder]);
  rehearsal.container("auth-publico", ["--network", network, "--ip", PUBLIC_AUTH, "--user", "0", "-v", `${rehearsal.folder}:/tls:ro`, controllerImage, "node", "-e", tls]);
  cluster.connect(network);
  cluster.apply(`apiVersion: v1
kind: ConfigMap
metadata: {name: coredns-custom, namespace: kube-system}
data:
  ensaio.server: |
    ${DOMAIN}:53 {
      hosts {
        ${PUBLIC_AUTH} ${AUTH_HOST}
        10.43.0.1 ${INTERNAL_NAME}
      }
    }
`);
  cluster.kubectl(["-n", "kube-system", "rollout", "restart", "deployment/coredns"]);
  cluster.rollout("kube-system", "coredns");

  title("Os manifestos de producao, com as trocas do deploy-release.sh");
  cluster.apply("apiVersion: v1\nkind: Namespace\nmetadata: {name: braid}\n");
  const jwksServer = `const body = process.env.JWKS; require("node:http").createServer((request, response) => { response.setHeader("content-type", "application/json"); response.end(body); }).listen(3002)`;
  cluster.apply(
    [
      nodeWorkload("braid", "auth", controllerImage, jwksServer, { port: 3002, env: { JWKS } }),
      nodeWorkload("braid", "api", controllerImage, listener(3001), { port: 3001 }),
      nodeWorkload("braid", "mcp", controllerImage, listener(3003), { port: 3003 }),
      nodeWorkload("braid", "web", controllerImage, listener(3000), { port: 3000 }),
      nodeWorkload("braid", "worker", controllerImage, IDLE),
    ].join("---\n"),
  );
  const nodeAddresses = cluster.nodeAddresses().map((address) => `${address}/32, `).join("");
  const production = readFileSync("ops/production/box-controller.yaml", "utf8");
  const manifest = production
    .replaceAll("braid-box-controller:REPLACE_SHA", controllerImage)
    .replaceAll("braid-agent-box:REPLACE_SHA", boxImage)
    .replaceAll("REPLACE_DOMAIN", DOMAIN)
    .replace("except: [", `except: [${nodeAddresses}`)
    .replace(/(name: EGRESS_ALLOWED_HOSTS, value: "[^"]*)"/, `$1 ${INTERNAL_NAME}"`);
  if (!manifest.includes(INTERNAL_NAME) || manifest.includes("REPLACE_")) throw new Error("as trocas do manifesto nao pegaram");
  console.log(cluster.apply(manifest).split("\n").map((line) => `  ${line}`).join("\n"));
  for (const deployment of ["auth", "api", "mcp", "web", "worker", "box-controller"]) cluster.rollout("braid", deployment);
  cluster.rollout("braid-boxes", "egress-proxy");

  // Sem DNS no cluster todo bloqueio abaixo pareceria provado: para aqui.
  await cluster.until(`o DNS do cluster resolver ${AUTH_HOST} e o registro do npm`, () => cluster.exec("braid", "worker", ["node", "-e", `const d = require("node:dns").promises; Promise.all(["${AUTH_HOST}", "registry.npmjs.org"].map((n) => d.lookup(n))).catch(() => process.exit(1))`]).status === 0, 180_000);

  const post = (from, url, headers, body) => {
    const script = `const [url, headers, body] = process.argv.slice(1); fetch(url, { method: "POST", headers: JSON.parse(headers), body }).then(async (r) => console.log(JSON.stringify({ status: r.status, body: await r.text() })), (e) => console.log(JSON.stringify({ status: 0, body: String(e.cause ?? e) })));`;
    const result = cluster.exec("braid", from, ["node", "-e", script, url, JSON.stringify(headers), JSON.stringify(body)]);
    if (result.status !== 0) throw new Error(result.stderr);
    return JSON.parse(result.stdout);
  };
  /** Um pedido ao controlador, assinado como o auth assina, do pod do auth. */
  const controller = (op, userId) => post("auth", `http://box-controller.braid.svc.cluster.local:3810/v1/boxes/${op}`, { "x-braid-box-request": boxRequest(userId, op), "content-type": "application/json" }, { userId });

  title("ops/production/check-computers.sh, como ele esta");
  const conference = spawnSync("bash", ["ops/production/check-computers.sh"], { encoding: "utf8", env: { ...process.env, PATH: `${cluster.kubectlShim()}:${process.env.PATH}` }, timeout: 900_000 });
  console.log(`${conference.stdout}${conference.stderr}`.replace(/^/gm, "  | "));
  const failures = conference.stdout.split("\n").filter((line) => line.includes("FALHA  "));
  // O armazenamento padrao do k3s nao impoe o limite de disco: a unica falha esperada.
  check(failures.length === 1 && failures[0].includes("o limite de disco NAO e aplicado"), "a conferencia so falha no limite de disco (local-path), como em producao", failures.join("\n"));

  title("O computador de uma pessoa, pedido ao controlador como o auth pede");
  let wake;
  for (let attempt = 0; attempt < 3; attempt++) {
    wake = controller("wake", "ana");
    if (wake.status === 200) break;
    await sleep(5000);
  }
  check(wake.status === 200, "wake pelo controlador", `${wake.status} ${wake.body}`);
  const box = userBoxId("ana");

  if (previous !== undefined) {
    title("Atualizacao: a regra antiga continua no cluster ate ser apagada");
    const old = previous.split(/^---$/m).filter((document) => /^kind: NetworkPolicy$/m.test(document) && /^ {2}name: boxes-egress-internet-only$/m.test(document));
    if (old.length !== 1) throw new Error("o arquivo de --antes nao tem a regra boxes-egress-internet-only");
    cluster.apply(old[0].replace("except: [", `except: [${nodeAddresses}`));
    check((await probeUntil("ABERTA", cluster, "braid-boxes", box, "1.1.1.1", 443)) === "ABERTA", "com a regra antiga junto das novas, o computador ainda alcanca a internet (as politicas somam)");
    const line = /^\s*kubectl (-n braid-boxes delete networkpolicy \S+ --ignore-not-found)$/m.exec(readFileSync("ops/production/deploy-release.sh", "utf8"))?.[1];
    if (!line) throw new Error("o deploy-release.sh nao apaga a regra antiga");
    console.log(`  kubectl ${line}\n  ${cluster.kubectl(line.split(" "))}`);
  }
  check((await probeUntil("FECHADA", cluster, "braid-boxes", box, "1.1.1.1", 443)) === "FECHADA", "o computador nao alcanca a internet direto");
  console.log(`  regras em braid-boxes: ${cluster.kubectl(["-n", "braid-boxes", "get", "networkpolicy", "-o", "jsonpath={.items[*].metadata.name}"])}`);

  title("A credencial: o computador continua conferindo o token da execucao");
  const call = (name, args, { token = runToken("ana") } = {}) =>
    post("worker", `${userBoxUrl("ana", { namespace: "braid-boxes" })}/mcp`, { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json", accept: "application/json, text/event-stream" }, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  const tool = (name, args) => {
    const answer = call(name, args);
    if (answer.status !== 200) return { failed: true, text: `HTTP ${answer.status} ${answer.body}` };
    const { result, error } = JSON.parse(answer.body);
    return { failed: Boolean(error) || result?.isError === true, text: error ? JSON.stringify(error) : result.content.map((block) => block.text ?? "").join("\n") };
  };
  const stranger = generateKeyPairSync("ed25519").privateKey;
  for (const [what, token, expected] of [
    ["sem token", "", 401],
    ["token assinado por outra chave", runToken("ana", stranger), 401],
    ["token de outra pessoa", runToken("bia"), 403],
    ["token do dono, assinado pelo auth (JWKS lido pelo proxy)", runToken("ana"), 200],
  ]) {
    const answer = call("bash", { command: "true" }, { token });
    check(answer.status === expected, `${what}: ${answer.status}`, answer.status === expected ? "" : answer.body);
  }

  title("Pelo terminal do computador: o que tem de funcionar");
  const works = (what, command, expected) => {
    const result = tool("bash", { command });
    check(!result.failed && expected.test(result.text), what, `$ ${command}\n${result.text.slice(-600)}`);
  };
  const refused = (what, command, expected) => {
    const result = tool("bash", { command });
    check(expected.test(result.text), what, `$ ${command}\n${result.text.slice(-600)}`);
  };
  works("as variaveis do proxy estao no terminal", "env | grep -iE 'proxy' | sort", /^HTTPS_PROXY=http:\/\/10\.43\.0\.200:3128$/m);
  works("npm instala um pacote do registro", "mkdir -p npm && cd npm && npm init -y >/dev/null && npm install --no-audit --no-fund left-pad@1.3.0 && node -e \"console.log('instalado', require('left-pad')('x', 3, '0'))\"", /instalado 00x/);
  works("pnpm instala um pacote do registro", "mkdir -p pn && cd pn && npm init -y >/dev/null && npm exec --yes pnpm@10 -- add is-number@7.0.0 && node -e \"console.log('instalado', require('is-number')(5))\"", /instalado true/);
  works("git clona um repositorio do GitHub", "git clone --depth 1 https://github.com/octocat/Hello-World.git && cat Hello-World/README", /Hello World!/);
  works("o fetch do Node baixa do dominio raw do GitHub", "node -e \"fetch('https://raw.githubusercontent.com/octocat/Hello-World/master/README').then((r) => r.text()).then(console.log)\"", /Hello World!/);
  works("o PyPI responde e entrega o arquivo de um pacote", "python3 -c \"import re,urllib.request as u; page=u.urlopen('https://pypi.org/simple/six/').read().decode(); url=re.findall(r'href=\\\"([^\\\"#]+whl)', page)[-1]; print(url.split('/')[2], len(u.urlopen(url).read()))\"", /files\.pythonhosted\.org [1-9]\d+/);

  title("Pelo terminal do computador: o que tem de falhar");
  const connect = (name) =>
    `node -e "const s=require('node:net').connect(3128,'10.43.0.200',()=>s.write('CONNECT ${name}:443 HTTP/1.1\\r\\nHost: ${name}:443\\r\\n\\r\\n'));let d='';s.on('data',(c)=>d+=c);s.on('close',()=>console.log(d));setTimeout(()=>s.destroy(),8000)"`;
  refused("destino fora da lista: recusado com o nome e onde mudar", connect("example.com"), /403 Fora da lista: example\.com[\s\S]*EGRESS_ALLOWED_HOSTS em ops\/production\/box-controller\.yaml/);
  refused("destino da lista que resolve para endereco interno: recusado", connect(INTERNAL_NAME), /403[\s\S]*Endere/);
  refused("git de um destino fora da lista", "git clone --depth 1 https://gitlab.com/gitlab-org/gitlab-test.git 2>&1; echo saiu $?", /403[\s\S]*saiu 128/);
  refused("http sem TLS", "node -e \"fetch('http://registry.npmjs.org/').then((r) => console.log('status', r.status), (e) => console.log('falhou', String(e.cause ?? e)))\"", /status 403|falhou/);
  refused("sem o proxy, o nome nao resolve", "env -u HTTPS_PROXY -u https_proxy -u NODE_USE_ENV_PROXY node -e \"fetch('https://registry.npmjs.org/').then(() => console.log('SAIU'), (e) => console.log('falhou', e.cause.code))\"", /falhou (EAI_AGAIN|ENOTFOUND)/);
  refused("consulta de nomes externos", "node -e \"require('node:dns').resolve4('example.com', (e, a) => console.log(e ? 'falhou ' + e.code : 'RESOLVEU ' + a))\"", /falhou/);
  refused(
    "sem o proxy, TCP direto por IP (internet, DNS publico, API do Kubernetes)",
    "node -e \"for (const [h, p] of [['1.1.1.1', 443], ['8.8.8.8', 53], ['10.43.0.1', 443]]) { const s = require('node:net').connect(p, h); s.setTimeout(3000, () => { console.log('fechada', h, p); s.destroy(); }); s.on('connect', () => { console.log('ABERTA', h, p); s.destroy(); }); s.on('error', () => console.log('fechada', h, p)); }\"",
    /^(?![\s\S]*ABERTA)[\s\S]*fechada 1\.1\.1\.1 443/,
  );

  title("Pelo navegador da tela do computador");
  const listed = tool("browser_navigate", { url: "https://github.com/octocat/Hello-World" });
  check(!listed.failed && /Hello-World/.test(listed.text), "abre um nome da lista", listed.text.slice(0, 400));
  const unlisted = tool("browser_navigate", { url: "https://example.com/" });
  check(!/Example Domain/.test(unlisted.text), "nao abre um nome fora da lista", unlisted.text.slice(0, 400));
  const log = cluster.kubectl(["-n", "braid-boxes", "logs", "deploy/egress-proxy"]);
  check(/recusado example\.com:443/.test(log), "o proxy registrou a recusa, com o nome", [...new Set(log.split("\n").filter((line) => line.includes("recusado")))].slice(0, 20).join("\n"));
  check(probe(cluster, "braid-boxes", box, "1.1.1.1", 443) === "FECHADA", "depois de tudo, o computador segue sem internet direta");
} catch (error) {
  console.error(error);
  failed++;
} finally {
  rehearsal.cleanup();
}
console.log(failed === 0 ? "\nEnsaio: passou." : `\nEnsaio: FALHOU (${failed}).`);
process.exit(failed === 0 ? 0 : 1);
