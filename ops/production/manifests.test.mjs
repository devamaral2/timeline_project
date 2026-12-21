// O que nao e segredo vem dos manifests versionados (#451): cada contêiner define os enderecos, portas, ambiente e limites
// que o processo dele le, para nada disso depender do Environment do 1Password nem dos valores locais do carregador.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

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
      AUTH_PASSWORD_BLOCKLIST_TIMEOUT_MS: "2000",
      AUTH_PASSWORD_EMAIL_LIMIT: "5",
      AUTH_PASSWORD_IP_LIMIT: "30",
      AUTH_PASSWORD_WINDOW_SECONDS: "900",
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
      API_SERVICE_URL: "http://api.braid.svc.cluster.local:3001",
      AUTH_SERVICE_URL: "http://auth.braid.svc.cluster.local:3002",
    },
    web: { NODE_ENV: "production", AUTH_SERVICE_URL: "http://auth.braid.svc.cluster.local:3002", MCP_PUBLIC_URL: "https://api.REPLACE_DOMAIN/mcp" },
  },
  "box-controller.yaml": {
    "box-controller": { NODE_ENV: "production", BOX_CONTROLLER_HOST: "0.0.0.0", BOX_CONTROLLER_PORT: "3810" },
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
  for (const name of ["BACKEND_URL", "AUTH_SERVICE_URL"]) {
    assert.match(dockerfile, new RegExp(`^ARG ${name}=${gateway}$`, "m"), name);
  }
});
