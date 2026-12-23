// O que nao e segredo vem dos manifests versionados (#451): cada contêiner define os enderecos, portas, ambiente e limites
// que o processo dele le, para nada disso depender do Environment do 1Password nem dos valores locais do carregador.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { documentOf, documentsOf, podOf } from "./manifest.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const read = (file) => readFileSync(join(HERE, file), "utf8");

/** As variaveis literais (`- {name: X, value: Y}`) do Deployment `name`. */
function envOf(file, name) {
  const deployment = read(file)
    .split(/^---$/m)
    .find((doc) => doc.includes("kind: Deployment\n") && new RegExp(`^  name: ${name}$`, "m").test(doc));
  assert.ok(deployment, `Deployment ${name} em ${file}`);
  return Object.fromEntries(
    [...deployment.matchAll(/- \{name: ([A-Z0-9_]+), value: "?([^}"]*)"?\}/g)].map((match) => [match[1], match[2]]),
  );
}

// Explicitas tambem porque o Kubernetes injeta `<SERVICO>_PORT=tcp://...` para cada Service do namespace (`API_PORT`,
// `AUTH_PORT`, `MCP_PORT`, `BOX_CONTROLLER_PORT`): so o valor do manifesto o substitui.
const EXPECTED = {
  "apps.template.yaml": {
    api: {
      NODE_ENV: "production",
      API_HOST: "0.0.0.0",
      API_PORT: "3001",
      AUTH_SERVICE_URL: "http://auth.braid.svc.cluster.local:3002",
    },
    auth: {
      NODE_ENV: "production",
      AUTH_HOST: "0.0.0.0",
      AUTH_PORT: "3002",
      API_SERVICE_URL: "http://api.braid.svc.cluster.local:3001",
      MCP_SERVICE_URL: "http://mcp.braid.svc.cluster.local:3003",
      AUTH_WEB_APP_URL: "https://web.REPLACE_DOMAIN",
      AUTH_PUBLIC_HOSTS: "auth.REPLACE_DOMAIN,api.REPLACE_DOMAIN",
      AUTH_PASSWORD_BLOCKLIST_TIMEOUT_MS: "2000",
      AUTH_PASSWORD_EMAIL_LIMIT: "5",
      AUTH_PASSWORD_IP_LIMIT: "30",
      AUTH_PASSWORD_WINDOW_SECONDS: "900",
      AUTH_TRUSTED_PROXIES: "10.42.0.0/16",
      AUTH_INTERNAL_PORT: "3700",
      AUTH_WORKER_TOKEN_ISSUER: "https://kubernetes.default.svc.cluster.local",
      AUTH_WORKER_TOKEN_JWKS_URL: "https://kubernetes.default.svc.cluster.local/openid/v1/jwks",
      AUTH_KUBERNETES_TOKEN_FILE: "/var/run/braid/kube-token/token",
      AUTH_WORKER_NAMESPACE: "braid",
      AUTH_WORKER_SERVICE_ACCOUNT: "braid-worker",
      NODE_EXTRA_CA_CERTS: "/var/run/braid/kube-ca/ca.crt",
    },
    mcp: {
      NODE_ENV: "production",
      MCP_HOST: "0.0.0.0",
      MCP_PORT: "3003",
      AUTH_SERVICE_URL: "http://auth.braid.svc.cluster.local:3002",
    },
    web: { NODE_ENV: "production", AUTH_SERVICE_URL: "http://auth.braid.svc.cluster.local:3002", MCP_PUBLIC_URL: "https://api.REPLACE_DOMAIN/mcp" },
  },
  "box-controller.yaml": {
    "box-controller": { NODE_ENV: "production", BOX_CONTROLLER_HOST: "0.0.0.0", BOX_CONTROLLER_PORT: "3810" },
    "egress-proxy": { NODE_ENV: "production", EGRESS_PROXY_HOST: "0.0.0.0", EGRESS_PROXY_PORT: "3128" },
  },
};

for (const [file, deployments] of Object.entries(EXPECTED)) {
  for (const [name, expected] of Object.entries(deployments)) {
    test(`${file}: o contêiner ${name} define o que nao e segredo`, () => {
      const env = envOf(file, name);
      for (const [key, value] of Object.entries(expected)) assert.equal(env[key], value, key);
    });
  }
}

test("a imagem do web e construida so com valores versionados: sem 1Password, sem segredo e sem id de Environment", () => {
  const dockerfile = read("../../apps/web/Dockerfile");
  assert.doesNotMatch(dockerfile, /onepassword|OP_SERVICE_ACCOUNT_TOKEN|OP_ENVIRONMENT_ID|ONEPASSWORD_SCOPE|--mount=type=secret|BUILD_NONCE/i);
  // O build do Next serializa os rewrites: o destino e o Service do auth, o mesmo que o manifesto do web da em runtime.
  const gateway = envOf("apps.template.yaml", "web").AUTH_SERVICE_URL;
  assert.match(dockerfile, new RegExp(`^ARG BACKEND_URL=${gateway}$`, "m"));
});

// A saida dos boxes (ADR 0084): o box so alcanca o proxy, e o proxy so a lista, na 443.
const BOXES = "box-controller.yaml";
/** A regra inteira de uma NetworkPolicy do namespace dos boxes, sem os comentarios. */
const policy = (name) => {
  const doc = documentOf(BOXES, "NetworkPolicy", name);
  assert.ok(doc, `NetworkPolicy ${name}`);
  return doc.split("\n").filter((line) => !line.trim().startsWith("#") && line.trim() !== "").join("\n").split("\nspec:\n")[1];
};

test("a lista de saida padrao tem os registros de pacotes, o GitHub e o auth, o mesmo nome de onde o box le o JWKS", () => {
  const list = envOf(BOXES, "egress-proxy").EGRESS_ALLOWED_HOSTS.split(/[\s,]+/);

  for (const name of ["registry.npmjs.org", "pypi.org", "files.pythonhosted.org", "github.com", "api.github.com", "codeload.github.com", ".githubusercontent.com", "github.githubassets.com"]) {
    assert.ok(list.includes(name), name);
  }
  assert.ok(list.includes(envOf(BOXES, "box-controller").AGENT_BOX_AUTH_JWKS_URL.match(/^https:\/\/([^/]+)\//)[1]), "o auth");
  assert.ok(!list.some((entry) => entry.includes("*")), "sem curinga");
});

test("o proxy roda no namespace dos boxes, com a imagem do controlador e as restricoes dos outros pods, sem token do Kubernetes", () => {
  const { deployment, containers: [proxy] } = podOf(BOXES, "egress-proxy");

  assert.match(deployment, /^  namespace: braid-boxes$/m);
  assert.equal(proxy.image, "braid-box-controller:REPLACE_SHA");
  assert.deepEqual(proxy.command, ["node", "apps/box-controller/dist/egress-proxy.main.js"]);
  assert.match(deployment, /^      automountServiceAccountToken: false$/m);
  assert.match(deployment, /^      enableServiceLinks: false$/m);
  assert.doesNotMatch(deployment, /serviceAccountName/);
  for (const line of ["runAsNonRoot: true", "runAsUser: 1000", "allowPrivilegeEscalation: false", "readOnlyRootFilesystem: true", "capabilities: {drop: [ALL]}", "seccompProfile: {type: RuntimeDefault}"]) {
    assert.ok(proxy.raw.includes(`            ${line}`), line);
  }
  assert.match(proxy.raw, /limits: \{cpu: \S+, memory: \d+[MG]i[,}]/);
  // O rotulo nao e o dos boxes: as politicas deles nao valem para o proxy.
  assert.match(deployment, /labels: \{app: egress-proxy\}/);
});

test("o box recebe o proxy por endereco: o ClusterIP fixo do Service dele", () => {
  const service = documentOf(BOXES, "Service", "egress-proxy");
  const address = service.match(/^  clusterIP: (\S+)$/m)[1];

  assert.match(service, /^  namespace: braid-boxes$/m);
  assert.match(service, /\{port: 3128, targetPort: 3128\}/);
  assert.equal(envOf(BOXES, "box-controller").AGENT_BOX_EGRESS_PROXY, `http://${address}:3128`);
});

test("do box so se chega ao proxy: nem DNS, nem internet", () => {
  assert.equal(
    policy("boxes-egress-proxy-only"),
    [
      "  podSelector:",
      "    matchLabels: {app: agent-box}",
      "  policyTypes: [Egress]",
      "  egress:",
      "    - to:",
      "        - podSelector:",
      "            matchLabels: {app: egress-proxy}",
      "      ports:",
      "        - {protocol: TCP, port: 3128}",
    ].join("\n"),
  );
  // As politicas somam: a antiga, que abria a internet, nao pode continuar no manifesto, e nenhuma outra solta a saida do box.
  const others = documentsOf(BOXES).filter((doc) => /^kind: NetworkPolicy$/m.test(doc) && /^  namespace: braid-boxes$/m.test(doc) && /ipBlock/.test(doc));
  assert.equal(others.length, 1);
  assert.match(others[0], /^  name: egress-proxy-egress$/m);
});

test("o proxy so aceita os boxes, e so sai para o DNS e para a 443 publica", () => {
  assert.match(policy("egress-proxy-from-boxes-only"), /podSelector:\n    matchLabels: \{app: egress-proxy\}\n  policyTypes: \[Ingress\]\n  ingress:\n    - from:\n        - podSelector:\n            matchLabels: \{app: agent-box\}\n      ports:\n        - \{protocol: TCP, port: 3128\}$/);
  const egress = policy("egress-proxy-egress");
  assert.match(egress, /matchLabels: \{app: egress-proxy\}\n  policyTypes: \[Egress\]/);
  assert.match(egress, /matchLabels: \{k8s-app: kube-dns\}/);
  assert.match(egress, /cidr: 0\.0\.0\.0\/0\n            except: \[10\.0\.0\.0\/8, 172\.16\.0\.0\/12, 192\.168\.0\.0\/16, 100\.64\.0\.0\/10, 169\.254\.0\.0\/16, 127\.0\.0\.0\/8\]\n      ports:\n        - \{protocol: TCP, port: 443\}$/);
});
