// Os dois pods da mesma imagem (ADR 0071): a API, com as migrations num initContainer, e o worker, no proprio Deployment. Aqui se
// confere o que o manifesto promete; o comportamento dos processos esta em `test/supervisor`, e a ordem do deploy (parar o worker,
// migrar, subir o worker) em `deploy-release.test.mjs`.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { documentOf, documentsOf, podOf, probeCommand } from "./manifest.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (path) => readFileSync(join(ROOT, path), "utf8");
const apiPod = podOf("apps.template.yaml", "api");
const workerPod = podOf("apps.template.yaml", "worker");
const [migrate] = apiPod.initContainers;
const [api] = apiPod.containers;
const [worker] = workerPod.containers;

describe("o pod da API", () => {
  test("as migrations rodam num initContainer, uma vez, antes da API, sem segredo nenhum; o pod nao tem outro container", () => {
    assert.deepEqual(apiPod.initContainers.map((container) => container.name), ["migrate"]);
    assert.deepEqual(apiPod.containers.map((container) => container.name), ["api"]);
    assert.deepEqual(migrate.command, ["node", "scripts/db/migrate.cjs"]);
    assert.doesNotMatch(migrate.raw, /envFrom|secretRef|secretKeyRef/);
  });

  test("so o pod da API migra: o worker nao tem initContainer nem roda o passo de migrations", () => {
    assert.deepEqual(workerPod.initContainers, []);
    assert.doesNotMatch(workerPod.deployment, /migrate/);
  });

  test("a API continua respondendo com o worker fora do ar: sao Deployments e Services separados, e so a API tem Service", () => {
    assert.match(documentOf("apps.template.yaml", "Service", "api"), /^  selector: \{app: api\}$/m);
    assert.doesNotMatch(documentOf("apps.template.yaml", "Service", "api"), /publishNotReadyAddresses/);
    assert.equal(documentOf("apps.template.yaml", "Service", "worker"), "");
    assert.match(apiPod.deployment, /^      labels: \{app: api\}$|^      labels: \{app: api\}/m);
    assert.match(workerPod.deployment, /labels: \{app: worker\}/);
  });

  test("cada pod recria o proprio, sem os dois abrirem o banco ao mesmo tempo no mesmo pod novo e velho (Recreate)", () => {
    for (const pod of [apiPod, workerPod]) assert.match(pod.deployment, /^  strategy: \{type: Recreate\}$/m, pod.containers[0].name);
  });
});

describe("o pod do worker", () => {
  test("nasce com zero replicas: so o deploy o sobe, depois das migrations", () => {
    assert.match(workerPod.deployment, /^  replicas: 0$/m);
    assert.match(apiPod.deployment, /^  replicas: 1$/m);
  });

  test("a API, as migrations e o worker usam a mesma imagem", () => {
    for (const container of [migrate, api, worker]) assert.equal(container.image, "braid-api:REPLACE_SHA", container.name);
  });

  test("a API e o CMD da imagem e o worker troca o comando: os dois sobem o node direto, sem carregador (#461)", () => {
    const dockerfile = read("apps/api/Dockerfile");
    assert.match(dockerfile, /^CMD \["node", "apps\/api\/dist\/main\.js"\]$/m);
    assert.equal(api.command, undefined);
    assert.deepEqual(worker.command, ["node", "apps/worker/dist/main.js"]);
    for (const container of [migrate, api, worker]) assert.equal(container.env.ONEPASSWORD_SCOPE, undefined, container.name);
    // O que o manifesto manda rodar tem de estar na imagem.
    assert.match(dockerfile, /^COPY .*--from=pruner \/app\/scripts\/db \.\/scripts\/db$/m);
    assert.match(dockerfile, /^COPY .*--from=builder \/app\/apps\/worker\/dist \.\/apps\/worker\/dist$/m);
    assert.doesNotMatch(dockerfile, /supervisor/);
    assert.ok(read(".dockerignore").split("\n").includes("!scripts/db"), "o contexto de build sem scripts/db");
  });

  test("os dois pods montam o mesmo volume em /data, e tudo o que os dois leem e escrevem fica nele", () => {
    for (const container of [migrate, api, worker]) {
      assert.match(container.raw, /- \{name: data, mountPath: \/data\}/, container.name);
      assert.equal(container.env.API_DATABASE_PATH, "/data/api.sqlite", container.name);
      assert.equal(container.env.AGENTS_DATABASE_PATH, "/data/agents.sqlite", container.name);
    }
    for (const container of [api, worker]) assert.equal(container.env.AGENT_FILES_DIR, "/data/agent-files", container.name);
    for (const pod of [apiPod, workerPod]) assert.match(pod.deployment, /persistentVolumeClaim: \{claimName: api-data\}/);
  });

  test("cada pod pede so o que o proprio codigo usa, e cada variavel e de um pod so", () => {
    for (const name of ["WORKER_ALIVE_FILE", "AUTH_INTERNAL_URL", "AUTH_CREDENTIAL_FILE"]) {
      assert.ok(worker.env[name], `o worker sem ${name}`);
      assert.equal(api.env[name], undefined, `a API com ${name}`);
    }
    assert.equal(worker.env.AUTH_SERVICE_URL, api.env.AUTH_SERVICE_URL);
    // O worker chama o MCP do app pelo auth: nao ha mais endereco do MCP nem segredo no manifesto.
    for (const name of ["BRAID_MCP_URL", "MCP_URL", "MCP_TOKEN", "AGENT_RUN_TOKEN_SECRET", "AGENT_BOX_MASTER_SECRET"]) {
      assert.equal(worker.env[name], undefined, `o worker com ${name}`);
      assert.equal(api.env[name], undefined, `a API com ${name}`);
    }
    // Os dois acham os boxes pelo mesmo namespace: o worker para as ferramentas, a API para a tela (ADR 0065).
    // A API acha a tela pelo nome derivado do id; o worker recebe o endereco do auth junto com o computador ligado (ADR 0064).
    assert.ok(api.env.AGENT_BOX_NAMESPACE);
    assert.equal(worker.env.AGENT_BOX_NAMESPACE, undefined);
    assert.equal(api.env.WORKER_AGENTS_CANCEL_POLL_MS, worker.env.WORKER_AGENTS_CANCEL_POLL_MS);
  });

  test("os segredos e as variaveis do worker ficam so no pod dele: a API so referencia o ConfigMap dela, nenhum Secret", () => {
    assert.deepEqual(api.envFrom, [{ kind: "configMapRef", name: "api-config", optional: true }]);
    assert.deepEqual(worker.envFrom, [{ kind: "secretRef", name: "worker-secrets", optional: false }]);
    assert.doesNotMatch(apiPod.deployment, /secretRef|secretKeyRef|worker-secrets/);
    assert.doesNotMatch(workerPod.deployment, /api-config/);
    for (const name of ["VAULT_PRIVATE_KEY", "FREE_MODEL_API_KEY", "FREE_MODEL", "FREE_VISION_MODEL", "FREE_REQUEST_LIMIT"]) {
      assert.equal(api.env[name], undefined, `a API com ${name}`);
      assert.doesNotMatch(apiPod.deployment, new RegExp(`\\b${name}\\b`), `o pod da API cita ${name}`);
    }
  });

  test("o worker, sem porta, tem a sonda propria: o sinal de vida do laco, na subida, na prontidao e na vida", () => {
    assert.doesNotMatch(worker.raw, /containerPort|tcpSocket|httpGet/);
    const commands = ["startupProbe", "readinessProbe", "livenessProbe"].map((probe) => probeCommand(worker, probe));
    for (const command of commands) assert.deepEqual(command?.slice(0, 2), ["sh", "-c"]);
    assert.equal(new Set(commands.map((command) => command[2])).size, 1);
    assert.match(commands[0][2], /WORKER_ALIVE_FILE/);
    // A idade do arquivo que o worker renova, nao so a existencia.
    assert.match(commands[0][2], /-mmin -1/);
  });

  test("memoria e processador tem pedido e limite em cada container", () => {
    for (const container of [migrate, api, worker]) {
      assert.match(container.raw, /requests: \{cpu: \S+, memory: \d+[MG]i[,}]/, container.name);
      assert.match(container.raw, /limits: \{cpu: \S+, memory: \d+[MG]i[,}]/, container.name);
    }
  });
});

describe("a credencial do Kubernetes", () => {
  const manifests = ["apps.template.yaml", "ai-memory.yaml", "box-controller.yaml"];
  const deployments = manifests.flatMap((file) => documentsOf(file).filter((doc) => /^kind: Deployment$/m.test(doc)));

  test("so o controlador dos boxes, o worker e o auth têm conta de servico, cada um a sua; a API e os demais nada", () => {
    const names = deployments.map((doc) => doc.match(/^  name: (\S+)$/m)[1]);
    assert.deepEqual(names, ["api", "worker", "web", "auth", "mcp", "ai-memory", "egress-proxy", "box-controller"]);
    for (const [index, doc] of deployments.entries()) {
      if (names[index] === "box-controller") {
        assert.match(doc, /^      serviceAccountName: box-controller$/m);
        continue;
      }
      assert.match(doc, /^      automountServiceAccountToken: false$/m, names[index]);
      if (names[index] === "worker") assert.match(doc, /^      serviceAccountName: braid-worker$/m);
      else if (names[index] === "auth") assert.match(doc, /^      serviceAccountName: auth$/m);
      else assert.doesNotMatch(doc, /serviceAccountName/, names[index]);
    }
  });
});

describe("os comandos dos runbooks nos dois pods", () => {
  const runbooks = readdirSync(join(ROOT, "docs/runbook")).filter((file) => file.endsWith(".md"));
  // As continuacoes de linha (`\`) juntas: o comando inteiro numa linha.
  const commands = runbooks.flatMap((file) =>
    read(`docs/runbook/${file}`).replace(/\\\n\s*/g, " ").split("\n").map((line) => ({ file, line })),
  );
  const onApiPod = commands.filter(({ line }) => /kubectl\b.*\b(exec|logs)\b.*\bdeploy(ment)?\/api\b/.test(line));

  test("todo exec e logs no pod da API diz em qual container entra (`api` ou `migrate`); o worker tem pod proprio e nunca e `-c worker`", () => {
    assert.ok(onApiPod.length > 0);
    for (const { file, line } of onApiPod) assert.match(line, / -c (api|migrate)\b/, `${file}: ${line.trim()}`);
    for (const { file, line } of commands) assert.doesNotMatch(line, /\bdeploy(ment)?\/api\b.* -c worker\b/, `${file}: ${line.trim()}`);
  });

  test("a volta a imagem anterior troca os containers do pod da API e, a parte, o do worker", () => {
    const rollback = commands.filter(({ line }) => /kubectl\b.*set image.*deployment\/(api|worker)\b/.test(line));
    assert.ok(rollback.length > 0, "sem comando de volta dos pods");
    const forApi = rollback.filter(({ line }) => /deployment\/api\b/.test(line));
    const forWorker = rollback.filter(({ line }) => /deployment\/worker\b/.test(line));
    assert.ok(forApi.length > 0 && forWorker.length > 0, "a volta tem de cobrir os dois Deployments");
    for (const { line } of forApi) for (const container of [migrate, api]) assert.match(line, new RegExp(`\\b${container.name}=braid-api:`), line.trim());
    for (const { line } of forWorker) assert.match(line, /\bworker=braid-api:/, line.trim());
  });
});
