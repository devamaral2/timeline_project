// O pod da API (ADR 0058): a API e o worker em dois containers da mesma imagem, com as migrations num initContainer antes
// deles. Aqui se confere o que o manifesto promete; o comportamento dos processos esta em `test/supervisor`.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { documentOf, documentsOf, podOf, probeCommand } from "./manifest.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (path) => readFileSync(join(ROOT, path), "utf8");
const pod = podOf("apps.template.yaml", "api");
const [migrate] = pod.initContainers;
const [api, worker] = pod.containers;

describe("o pod da API", () => {
  test("as migrations rodam num initContainer, uma vez, antes da API e do worker, sem segredo nenhum", () => {
    assert.deepEqual(pod.initContainers.map((container) => container.name), ["migrate"]);
    assert.deepEqual(pod.containers.map((container) => container.name), ["api", "worker"]);
    assert.deepEqual(migrate.command, ["node", "scripts/db/migrate.cjs"]);
    assert.doesNotMatch(migrate.raw, /envFrom|secretRef|secretKeyRef/);
  });

  test("os tres containers usam a mesma imagem", () => {
    for (const container of [migrate, api, worker]) assert.equal(container.image, "braid-api:REPLACE_SHA", container.name);
  });

  test("a API e o CMD da imagem; o worker troca o comando e o contrato de variaveis no carregador", () => {
    const dockerfile = read("apps/api/Dockerfile");
    assert.match(dockerfile, /^ENV ONEPASSWORD_SCOPE=api-runtime$/m);
    assert.match(dockerfile, /^CMD \["node", "scripts\/onepassword\/exec\.mjs", "node", "apps\/api\/dist\/main\.js"\]$/m);
    assert.equal(api.command, undefined);
    assert.equal(api.env.ONEPASSWORD_SCOPE, undefined);
    assert.deepEqual(worker.command, ["node", "scripts/onepassword/exec.mjs", "node", "apps/worker/dist/main.js"]);
    assert.equal(worker.env.ONEPASSWORD_SCOPE, "worker-runtime");
    // O que o manifesto manda rodar tem de estar na imagem.
    assert.match(dockerfile, /^COPY .*--from=pruner \/app\/scripts\/db \.\/scripts\/db$/m);
    assert.match(dockerfile, /^COPY .*--from=builder \/app\/apps\/worker\/dist \.\/apps\/worker\/dist$/m);
    assert.doesNotMatch(dockerfile, /supervisor/);
    assert.ok(read(".dockerignore").split("\n").includes("!scripts/db"), "o contexto de build sem scripts/db");
  });

  test("os tres montam o mesmo volume em /data, e tudo o que os dois leem e escrevem fica nele", () => {
    for (const container of [migrate, api, worker]) {
      assert.match(container.raw, /- \{name: data, mountPath: \/data\}/, container.name);
      assert.equal(container.env.API_DATABASE_PATH, "/data/api.sqlite", container.name);
      assert.equal(container.env.AGENTS_DATABASE_PATH, "/data/agents.sqlite", container.name);
    }
    for (const container of [api, worker]) assert.equal(container.env.AGENT_FILES_DIR, "/data/agent-files", container.name);
  });

  test("cada container pede so o que o proprio codigo usa", () => {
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
    // Os dois processos leem o mesmo valor do cancelamento (ADR 0039, item 7): ou os dois o definem, ou nenhum.
    // Os dois acham os boxes pelo mesmo namespace: o worker para as ferramentas, a API para a tela (ADR 0065).
    // A API acha a tela pelo nome derivado do id; o worker recebe o endereco do auth junto com o computador ligado (ADR 0064).
    assert.ok(api.env.AGENT_BOX_NAMESPACE);
    assert.equal(worker.env.AGENT_BOX_NAMESPACE, undefined);
    assert.equal(api.env.WORKER_AGENTS_CANCEL_POLL_MS, worker.env.WORKER_AGENTS_CANCEL_POLL_MS);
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

  test("a API continua respondendo com o worker fora do ar: o Service nao espera o pod inteiro ficar pronto", () => {
    assert.match(documentOf("apps.template.yaml", "Service", "api"), /^  publishNotReadyAddresses: true$/m);
  });

  test("um `kubectl logs` ou `exec` sem container cai na API, e um container nao ve os processos do outro", () => {
    assert.match(pod.deployment, /^        kubectl\.kubernetes\.io\/default-container: api$/m);
    // Com o PID compartilhado a API leria o ambiente do worker em /proc, e nele as chaves dele.
    assert.doesNotMatch(pod.deployment, /^\s+shareProcessNamespace:/m);
  });

  test("memoria e processador tem pedido e limite em cada container", () => {
    for (const container of [migrate, api, worker]) {
      assert.match(container.raw, /requests: \{cpu: \S+, memory: \d+[MG]i\}/, container.name);
      assert.match(container.raw, /limits: \{cpu: \S+, memory: \d+[MG]i\}/, container.name);
    }
  });
});

describe("a credencial do Kubernetes", () => {
  const manifests = ["apps.template.yaml", "ai-memory.yaml", "box-controller.yaml"];
  const deployments = manifests.flatMap((file) => documentsOf(file).filter((doc) => /^kind: Deployment$/m.test(doc)));

  test("so o controlador dos boxes, o pod da API (para o worker) e o auth têm conta de servico, cada um a sua; os demais nada", () => {
    const names = deployments.map((doc) => doc.match(/^  name: (\S+)$/m)[1]);
    assert.deepEqual(names, ["api", "web", "auth", "mcp", "ai-memory", "box-controller"]);
    for (const [index, doc] of deployments.entries()) {
      if (names[index] === "box-controller") {
        assert.match(doc, /^      serviceAccountName: box-controller$/m);
        continue;
      }
      assert.match(doc, /^      automountServiceAccountToken: false$/m, names[index]);
      if (names[index] === "api") assert.match(doc, /^      serviceAccountName: braid-worker$/m);
      else if (names[index] === "auth") assert.match(doc, /^      serviceAccountName: auth$/m);
      else assert.doesNotMatch(doc, /serviceAccountName/, names[index]);
    }
  });
});

describe("os comandos dos runbooks no pod com dois containers", () => {
  const runbooks = readdirSync(join(ROOT, "docs/runbook")).filter((file) => file.endsWith(".md"));
  // As continuacoes de linha (`\`) juntas: o comando inteiro numa linha.
  const commands = runbooks.flatMap((file) =>
    read(`docs/runbook/${file}`).replace(/\\\n\s*/g, " ").split("\n").map((line) => ({ file, line })),
  );
  const onApiPod = commands.filter(({ line }) => /kubectl\b.*\b(exec|logs)\b.*\bdeploy(ment)?\/api\b/.test(line));

  test("todo exec e logs no pod da API diz em qual container entra", () => {
    assert.ok(onApiPod.length > 0);
    for (const { file, line } of onApiPod) assert.match(line, / -c (api|worker|migrate)\b/, `${file}: ${line.trim()}`);
  });

  test("a volta a imagem anterior troca os tres containers do pod da API", () => {
    const rollback = commands.filter(({ line }) => /kubectl\b.*set image.*deployment\/api\b/.test(line));
    assert.ok(rollback.length > 0, "sem comando de volta do pod da API");
    for (const { line } of rollback) {
      for (const container of [migrate, api, worker]) assert.match(line, new RegExp(`\\b${container.name}=braid-api:`), line.trim());
    }
  });
});
