// O agente geral roda no worker, que tem pod proprio (ADR 0050 e 0071), e cada usuario tem o proprio box (ADR 0057). Este teste confere
// a fiacao dos manifestos: o pod da API acha os boxes pelo namespace deles e alcanca o MCP do app; o auth pede o box de cada usuario
// ao controlador; so o pod da API entra num box, um box nao alcanca outro, e o controlador so mexe no namespace dos boxes. Os
// limites de cada computador e o maximo de ligados (ADR 0064) ficam nos manifestos.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { podOf } from "./manifest.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (path) => readFileSync(join(ROOT, path), "utf8");
const apps = read("ops/production/apps.template.yaml");
const boxes = read("ops/production/box-controller.yaml");
// A rede do namespace `braid` (ADR 0086). O mapa inteiro e conferido em network-policies.test.mjs.
const network = read("ops/production/network-policies.template.yaml");

/** O valor literal de uma variavel de um manifesto (`- {name: X, value: ...}`). */
const envOf = (text, name) => text.match(new RegExp(`\\{name: ${name}, value: ([^}\\s]+)\\}`))?.[1];
/** So a parte de entrada de uma politica da rede do app, e de quem ela aceita (pelo rotulo `app`). */
const ingressOf = (name) => documentOf(network, "NetworkPolicy", name).split("\n  egress:")[0].split("\n  ingress:\n")[1] ?? "";
/** Um documento YAML do arquivo pelo `kind` e pelo `name`. */
const documentOf = (text, kind, name) => text.split(/^---$/m).find((doc) => doc.includes(`kind: ${kind}\n`) && new RegExp(`^  name: ${name}$`, "m").test(doc)) ?? "";

test("o worker acha os boxes pelo namespace deles, o mesmo em que o controlador os cria; o box compartilhado nao existe mais", () => {
  assert.equal(envOf(apps, "AGENT_BOX_NAMESPACE"), "braid-boxes");
  assert.equal(envOf(boxes, "AGENT_BOX_NAMESPACE"), "braid-boxes");
  assert.equal(envOf(apps, "AGENT_BOX_URL"), undefined);
  assert.match(boxes, /^kind: Namespace\nmetadata:\n  name: braid-boxes\n/m);
});

test("a porta do box e a mesma no Dockerfile, no modulo do nome e na NetworkPolicy", () => {
  const port = read("apps/agent-box/Dockerfile").match(/^ENV AGENT_BOX_PORT=(\d+)$/m)?.[1];
  assert.equal(port, read("packages/runtime/src/user-box.ts").match(/^export const USER_BOX_PORT = (\d+);$/m)?.[1]);
  assert.match(documentOf(boxes, "NetworkPolicy", "boxes-from-api-only"), new RegExp(`- \\{protocol: TCP, port: ${port}\\}`));
});

test("o worker fala com o MCP do app pelo auth, sem endereco nem segredo de MCP no manifesto", () => {
  for (const name of ["BRAID_MCP_URL", "MCP_URL", "MCP_TOKEN", "AGENT_RUN_TOKEN_SECRET", "AGENT_BOX_MASTER_SECRET", "AUTH_INTERNAL_SERVICE_KEY"]) {
    assert.equal(envOf(apps, name), undefined, name);
  }
});

test("o MCP do app atende no host da API, atras do auth: so o auth chega a ele, sem segredo proprio", () => {
  assert.equal(envOf(apps, "MCP_SERVICE_URL"), "http://mcp.braid.svc.cluster.local:3003");
  const deployment = (name) => documentOf(apps, "Deployment", name);
  assert.equal(envOf(deployment("auth"), "MCP_SERVICE_URL"), "http://mcp.braid.svc.cluster.local:3003");
  assert.equal(envOf(deployment("mcp"), "AUTH_SERVICE_URL"), "http://auth.braid.svc.cluster.local:3002");
  assert.equal(envOf(deployment("mcp"), "API_SERVICE_URL"), undefined);
  assert.doesNotMatch(deployment("mcp"), /envFrom|secretRef/);
  const ingresses = read("ops/production/ingress.template.yaml");
  assert.doesNotMatch(ingresses, /name: mcp\b/);
  assert.doesNotMatch(apps, /^kind: Ingress$/m);
  assert.match(documentOf(network, "NetworkPolicy", "rede-mcp"), /podSelector:\n    matchLabels: \{app: mcp\}\n  policyTypes: \[Ingress, Egress\]/);
  assert.deepEqual([...ingressOf("rede-mcp").matchAll(/matchLabels: \{app: ([a-z-]+)\}/g)].map((match) => match[1]), ["auth"]);
  assert.deepEqual([...ingressOf("rede-mcp").matchAll(/port: (\d+)/g)].map((match) => match[1]), ["3003"]);
});

test("o auth pede os boxes ao Service do controlador, e so o pod do auth chega a ele", () => {
  assert.equal(envOf(apps, "BOX_CONTROLLER_URL"), "http://box-controller.braid.svc.cluster.local:3810");
  assert.match(documentOf(boxes, "Service", "box-controller"), /namespace: braid\n[\s\S]*- \{port: 3810, targetPort: 3810\}/);
  assert.match(documentOf(network, "NetworkPolicy", "rede-box-controller"), /podSelector:\n    matchLabels: \{app: box-controller\}/);
  assert.deepEqual([...ingressOf("rede-box-controller").matchAll(/matchLabels: \{app: ([a-z-]+)\}/g)].map((match) => match[1]), ["auth"]);
});

test("o controlador le as chaves do auth por dentro do cluster, e cada computador pelo endereco publico que o release preenche (ADR 0061)", () => {
  assert.equal(envOf(boxes, "BOX_CONTROLLER_AUTH_JWKS_URL"), "http://auth.braid.svc.cluster.local:3002/.well-known/jwks.json");
  // Um box nao alcanca servico interno nenhum: o endereco dele e o do Ingress publico do auth.
  assert.equal(envOf(boxes, "AGENT_BOX_AUTH_JWKS_URL"), "https://auth.REPLACE_DOMAIN/.well-known/jwks.json");
  assert.match(read("ops/production/ingress.template.yaml"), /host: auth\.REPLACE_DOMAIN/);
  assert.match(read("ops/production/deploy-release.sh"), /s\/REPLACE_DOMAIN\/\$DOMAIN\/g" -e [^\n]*box-controller\.yaml/);
});

test("no namespace dos boxes tudo e negado, menos os pods da API e do worker entrando e o box saindo pelo proxy (ADR 0084)", () => {
  assert.match(documentOf(boxes, "NetworkPolicy", "default-deny"), /podSelector: \{\}\n  policyTypes: \[Ingress, Egress\]/);
  assert.match(
    documentOf(boxes, "NetworkPolicy", "boxes-from-api-only"),
    /- from:\n        - namespaceSelector:\n            matchLabels: \{kubernetes.io\/metadata.name: braid\}\n          podSelector:\n            matchExpressions:\n              - \{key: app, operator: In, values: \[api, worker\]\}/,
  );
  assert.match(documentOf(boxes, "NetworkPolicy", "boxes-egress-proxy-only"), /egress:\n    - to:\n        - podSelector:\n            matchLabels: \{app: egress-proxy\}/);
  const out = documentOf(boxes, "NetworkPolicy", "egress-proxy-egress");
  for (const range of ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "169.254.0.0/16"]) assert.ok(out.includes(range), range);
});

test("cada computador tem 1 CPU, 2 GiB e 5 GiB de disco, e no maximo 3 ficam ligados: tudo na configuracao versionada", () => {
  assert.equal(envOf(boxes, "AGENT_BOX_CPU_LIMIT"), '"1"');
  assert.equal(envOf(boxes, "AGENT_BOX_MEMORY_LIMIT"), "2Gi");
  assert.equal(envOf(boxes, "AGENT_BOX_STORAGE"), "5Gi");
  assert.equal(envOf(apps, "AGENT_BOX_MAX_AWAKE"), '"3"');
  assert.equal(envOf(apps, "AGENT_BOX_SLEEP_AFTER_MINUTES"), '"30"');
});

test("o controlador cria, atualiza e apaga so os quatro tipos do box, so no namespace dos boxes: sem list, watch nem curinga", () => {
  const role = documentOf(boxes, "Role", "box-controller");
  assert.match(role, /namespace: braid-boxes/);
  const rules = role.split("\n").filter((line) => !line.trim().startsWith("#")).join("\n");
  assert.deepEqual([...rules.matchAll(/verbs: \[([^\]]*)\]/g)].map((match) => match[1]), ["get, create, patch, delete", "get, create, patch, delete"]);
  assert.deepEqual([...rules.matchAll(/resources: \[([^\]]*)\]/g)].map((match) => match[1]), ["secrets, persistentvolumeclaims, services", "deployments"]);
  assert.doesNotMatch(rules, /\*/);
  assert.doesNotMatch(boxes, /kind: ClusterRole/);
  // Um Role e um RoleBinding so: nenhuma outra permissao para o controlador, em nenhum namespace.
  assert.equal(boxes.match(/^kind: Role$/gm).length, 1);
  assert.equal(boxes.match(/^kind: RoleBinding$/gm).length, 1);
  assert.match(documentOf(boxes, "RoleBinding", "box-controller"), /namespace: braid-boxes[\s\S]*name: box-controller\n    namespace: braid/);
});

test("os segredos antigos sairam das listas, dos escopos e dos manifestos: so o auth assina e a rede isola", () => {
  const loader = read("scripts/onepassword/loader.mjs");
  const environments = read("scripts/onepassword/environments.mjs");
  const removed = ["AUTH_INTERNAL_SERVICE_KEY", "AGENT_RUN_TOKEN_SECRET", "AGENT_RUN_TOKEN_TTL_MS", "AGENT_BOX_MASTER_SECRET", "AGENT_BOX_TOKEN_SECRET", "BOX_CONTROLLER_TOKEN", "MCP_TOKEN", "BRAID_MCP_TOKEN", "BRAID_MCP_URL"];
  for (const name of removed) {
    const word = new RegExp(`\\b${name}\\b`);
    assert.doesNotMatch(loader, word, `loader: ${name}`);
    assert.doesNotMatch(environments, word, `environments: ${name}`);
    assert.doesNotMatch(apps, word, `apps.template.yaml: ${name}`);
    assert.doesNotMatch(boxes, word, `box-controller.yaml: ${name}`);
  }
  assert.doesNotMatch(loader, /mcp-runtime|box-controller-runtime/);
  assert.doesNotMatch(boxes, /envFrom/);
});

test("em producao o worker usa a porta interna do auth e a credencial de conta de servico projetada so no container worker (ADR 0069)", () => {
  const apiPod = podOf("apps.template.yaml", "api");
  const [migrate] = apiPod.initContainers;
  const [api] = apiPod.containers;
  const [worker] = podOf("apps.template.yaml", "worker").containers;
  assert.equal(worker.env.AUTH_INTERNAL_URL, "http://auth-internal.braid.svc.cluster.local:3700");
  assert.equal(worker.env.AUTH_SERVICE_URL, "http://auth.braid.svc.cluster.local:3002");
  assert.equal(worker.env.AUTH_CREDENTIAL_FILE, "/var/run/braid/auth/token");
  assert.equal(migrate.env.AUTH_INTERNAL_URL, undefined);
  assert.equal(api.env.AUTH_INTERNAL_URL, undefined);
  assert.equal(migrate.env.AUTH_SERVICE_URL, undefined);
  assert.equal(api.env.AUTH_CREDENTIAL_FILE, undefined);
  assert.equal(migrate.env.AUTH_CREDENTIAL_FILE, undefined);
  // O worker vai ao MCP pelo auth; a API e o auth tambem falam com ele pelo endereco interno do cluster.
  assert.equal(worker.env.AUTH_SERVICE_URL, envOf(apps, "AUTH_SERVICE_URL"));

  const auth = podOf("apps.template.yaml", "auth").containers[0];
  assert.equal(auth.env.AUTH_INTERNAL_PORT, "3700");
  assert.equal(auth.env.AUTH_WORKER_TOKEN_ISSUER, "https://kubernetes.default.svc.cluster.local");
  assert.equal(auth.env.AUTH_WORKER_TOKEN_JWKS_URL, "https://kubernetes.default.svc.cluster.local/openid/v1/jwks");
  assert.equal(auth.env.AUTH_KUBERNETES_TOKEN_FILE, "/var/run/braid/kube-token/token");
  assert.equal(auth.env.AUTH_WORKER_NAMESPACE, "braid");
  assert.equal(auth.env.AUTH_WORKER_SERVICE_ACCOUNT, "braid-worker");
  assert.equal(auth.env.NODE_EXTRA_CA_CERTS, "/var/run/braid/kube-ca/ca.crt");

  const apiDeployment = documentOf(apps, "Deployment", "api");
  const workerDeployment = documentOf(apps, "Deployment", "worker");
  assert.doesNotMatch(apiDeployment, /braid-worker|serviceAccountToken|auth-credential/, "a API nao recebe a credencial do worker");
  assert.match(workerDeployment, /^      serviceAccountName: braid-worker$/m);
  assert.match(workerDeployment, /^      automountServiceAccountToken: false$/m);
  assert.match(
    workerDeployment,
    /- name: auth-credential\n\s+projected:\n\s+sources:\n\s+- serviceAccountToken:\n\s+audience: braid-auth\n\s+expirationSeconds: 3600\n\s+path: token/,
  );
  assert.match(documentOf(apps, "ServiceAccount", "braid-worker"), /^automountServiceAccountToken: false$/m);
  // So o worker monta a credencial; a API e as migrations nao a recebem.
  assert.match(worker.raw, /- \{name: auth-credential, mountPath: \/var\/run\/braid\/auth, readOnly: true\}/);
  assert.doesNotMatch(api.raw, /auth-credential/);
  assert.doesNotMatch(migrate.raw, /auth-credential/);
  // Nenhum outro pod ganha a credencial do worker; so o auth projeta um token proprio para ler o JWKS publico do cluster (sem a
  // audiencia braid-auth, e sem permissao nova: o ClusterRole padrao de discovery ja vale para todo ServiceAccount).
  for (const name of ["web", "mcp"]) assert.doesNotMatch(documentOf(apps, "Deployment", name), /serviceAccountToken:|auth-credential/, name);
  assert.doesNotMatch(documentOf(apps, "Deployment", "auth"), /auth-credential|audience: braid-auth/);
  assert.match(documentOf(apps, "Deployment", "auth"), /^      serviceAccountName: auth$/m);
  assert.match(auth.raw, /- \{name: kube-jwks-token, mountPath: \/var\/run\/braid\/kube-token, readOnly: true\}/);
  assert.equal([...apps.matchAll(/audience: braid-auth/g)].length, 1, "a audiencia braid-auth so existe na credencial do worker");
  assert.doesNotMatch(boxes, /serviceAccountToken:|auth-credential/);
  assert.doesNotMatch(read("ops/production/ai-memory.yaml"), /serviceAccountToken:|auth-credential/);
  // A CA do cluster no auth e um ConfigMap publico, nao uma credencial.
  assert.match(documentOf(apps, "Deployment", "auth"), /configMap:\n\s+name: kube-root-ca\.crt/);
});

test("a API acha o box de cada pessoa e abre so a tela, sem segredo: repassa a credencial que o auth assina (ADR 0065)", () => {
  const api = documentOf(apps, "Deployment", "api");
  assert.equal(envOf(api, "AGENT_BOX_NAMESPACE"), "braid-boxes");
  assert.doesNotMatch(api, /AGENT_BOX_MASTER_SECRET|AGENT_BOX_TOKEN_SECRET|SCREEN_(ROOT_)?SECRET/);
  const sources = readdirSync(join(ROOT, "apps/api/src"), { recursive: true }).filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"));
  assert.ok(sources.length > 0);
  for (const file of sources) assert.doesNotMatch(read(join("apps/api/src", file)), /AGENT_BOX_MASTER_SECRET|AGENT_BOX_TOKEN_SECRET|deriveUserBoxSecret|signRunToken/, file);
});

test("a porta interna do auth tem Service proprio fora do Ingress, e a regra de rede so aceita o pod do worker", () => {
  const ingress = read("ops/production/ingress.template.yaml");
  // Todo Ingress que chega ao auth chega a porta publica.
  assert.deepEqual([...ingress.matchAll(/name: auth\n\s+port:\n\s+number: (\d+)/g)].map((match) => match[1]), ["3002", "3002"]);
  assert.doesNotMatch(ingress, /auth-internal|3700|internal\/run-tokens/);

  const publicAuth = documentOf(apps, "Service", "auth");
  assert.deepEqual([...publicAuth.matchAll(/port: (\d+), targetPort: (\d+)/g)].map((match) => match[1]), ["3002"]);
  assert.doesNotMatch(publicAuth, /3700/);
  const internalService = documentOf(apps, "Service", "auth-internal");
  assert.match(internalService, /selector: \{app: auth\}/);
  assert.match(internalService, /- \{port: 3700, targetPort: 3700\}/);

  // A porta publica e de quem o mapa diz; a interna so aceita o pod do worker.
  const ingressRules = ingressOf("rede-auth").split("    - from:\n").filter(Boolean);
  assert.deepEqual(ingressRules.map((rule) => [...rule.matchAll(/port: (\d+)/g)].map((match) => match[1])), [["3002"], ["3700"]]);
  assert.match(ingressRules[1], /^        - podSelector:\n            matchLabels: \{app: worker\}\n      ports:/);
});

test("em producao AUTH_INTERNAL_* e a credencial ficam no manifesto, nao no 1Password: nao sao segredo (ADR 0069)", async () => {
  // O teste anterior proibia AUTH_INTERNAL_* nos manifestos porque a porta interna nao existia em producao (#467). Com a identidade
  // de servico do worker (#469), o manifesto aponta o worker para a porta interna e o auth para a credencial que confere; o que
  // continua fora do 1Password sao os nomes da porta e da credencial, que sao configuracao versionada, nunca valores secretos.
  assert.match(read("apps/auth/Dockerfile"), /^ENV NODE_ENV=production$/m);
  // Nenhum Environment da lista fechada guarda a porta interna ou a credencial: elas sao configuracao versionada.
  const { ENVIRONMENTS } = await import("../../scripts/onepassword/environments.mjs");
  for (const [environment, names] of Object.entries(ENVIRONMENTS)) {
    for (const name of names) assert.doesNotMatch(name, /AUTH_INTERNAL_(PORT|URL)|AUTH_CREDENTIAL_FILE|AUTH_WORKER_/, environment);
  }
});
