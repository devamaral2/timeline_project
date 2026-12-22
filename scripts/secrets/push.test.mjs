// Roda o `secrets:push` de verdade, com `op`, `ssh`, `kubectl`, `k3s` e `sudo` trocados por dubles (testing/stubs.mjs). O
// `ssh` de mentira roda o comando remoto num shell, entao o lado do servidor tambem e exercitado. Os valores so podem existir
// no cofre de mentira (o 1Password) e no cluster de mentira: `leaks()` procura um sentinela em argumentos, arquivos e saida.
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { createLab } from "./testing/lab.mjs";

const SENTINEL = "SENTINELA-9f3c1a";
const AUTH = { AUTH_KEY_ENCRYPTION_KEY: `${SENTINEL}-auth` };
const API = { VAULT_PUBLIC_KEY: `${SENTINEL}-publica-do-vault` };
const WORKER = {
  VAULT_PRIVATE_KEY: `${SENTINEL}-vault`,
  FREE_MODEL_API_KEY: `${SENTINEL}-modelo`,
  FREE_MODEL: `${SENTINEL}-nome-do-modelo`,
  FREE_VISION_MODEL: `${SENTINEL}-nome-do-modelo-com-visao`,
  FREE_REQUEST_LIMIT: `${SENTINEL}-limite`,
};

let lab;
beforeEach(() => {
  lab = createLab({ auth_prod: AUTH, api_prod: API, worker_prod: WORKER });
});
afterEach(() => {
  // Vale para todo caso, inclusive os de erro.
  assert.deepEqual(lab.leaks(SENTINEL), []);
  lab.close();
});

describe("envio", () => {
  test("o primeiro envio do auth cria o Secret, reinicia o auth e mostra so nomes e situacao", () => {
    const run = lab.push("auth");

    assert.equal(run.status, 0, run.all);
    assert.deepEqual(lab.data("secret", "auth-secrets"), AUTH);
    assert.match(run.stdout, /AUTH_KEY_ENCRYPTION_KEY: novo/);
    assert.deepEqual(run.restarted, ["auth"]);
    assert.deepEqual(lab.object("secret", "auth-secrets").metadata.annotations ?? {}, {});
    assert.equal(lab.object("secret", "worker-secrets"), undefined);
    assert.equal(lab.object("configmap", "api-config"), undefined);
    assert.deepEqual(run.reads, ["auth_prod"]);
  });

  test("sem servico, envia os tres; o worker leva o Secret dele e a API o ConfigMap dela", () => {
    const run = lab.push();

    assert.equal(run.status, 0, run.all);
    assert.deepEqual(lab.data("secret", "auth-secrets"), AUTH);
    assert.deepEqual(lab.data("secret", "worker-secrets"), WORKER);
    assert.deepEqual(lab.data("configmap", "api-config"), API);
    assert.deepEqual(run.restarted.sort(), ["api", "auth", "worker"]);
  });

  test("cada servico le so o proprio Environment: pedir a API nao toca no worker, e pedir o worker nao toca na API", () => {
    const api = lab.push("api");

    assert.equal(api.status, 0, api.all);
    assert.deepEqual(api.reads, ["api_prod"]);
    assert.deepEqual(lab.data("configmap", "api-config"), API);
    assert.equal(lab.object("secret", "worker-secrets"), undefined);
    assert.deepEqual(api.restarted, ["api"]);

    const worker = lab.push("worker");

    assert.equal(worker.status, 0, worker.all);
    assert.deepEqual(worker.reads, ["worker_prod"]);
    assert.deepEqual(lab.data("secret", "worker-secrets"), WORKER);
    assert.deepEqual(worker.restarted, ["worker"]);
    assert.equal(lab.object("secret", "auth-secrets"), undefined);
  });

  test("os objetos sao criados e trocados por inteiro, sem `apply` (que anota o conteudo no objeto)", () => {
    lab.push();
    lab.setEnvironment("worker_prod", { ...WORKER, FREE_MODEL: `${SENTINEL}-outro` });
    const run = lab.push("worker");

    assert.equal(run.status, 0, run.all);
    const writes = run.kubectl.filter((line) => / (create|replace|apply|patch|edit) /.test(line));
    assert.ok(writes.length > 0);
    for (const line of writes) assert.match(line, / (create|replace) -f -$/);
  });

  test("uma chave que sobrou no Secret do cluster sai no envio seguinte", () => {
    lab.push("auth");
    lab.editCluster((state) => {
      state.objects["secret/auth-secrets"].data.ANTIGA = Buffer.from("x").toString("base64");
    });
    const run = lab.push("auth");

    assert.equal(run.status, 0, run.all);
    assert.match(run.stdout, /ANTIGA: removido/);
    assert.deepEqual(lab.data("secret", "auth-secrets"), AUTH);
  });
});

describe("reinicio", () => {
  beforeEach(() => {
    assert.equal(lab.push().status, 0);
  });

  test("sem mudanca, nada e gravado e nada reinicia", () => {
    const run = lab.push();

    assert.equal(run.status, 0, run.all);
    assert.match(run.stdout, /AUTH_KEY_ENCRYPTION_KEY: igual/);
    assert.match(run.stdout, /VAULT_PRIVATE_KEY: igual/);
    assert.deepEqual(run.restarted, []);
    assert.deepEqual(run.kubectl.filter((line) => / (create|replace|annotate|exec|rollout) /.test(line)), []);
  });

  test("trocar um segredo do worker reinicia so o Deployment do worker, nem a API nem o auth", () => {
    lab.setEnvironment("worker_prod", { ...WORKER, FREE_MODEL_API_KEY: `${SENTINEL}-nova` });
    const run = lab.push();

    assert.equal(run.status, 0, run.all);
    assert.match(run.stdout, /FREE_MODEL_API_KEY: trocado/);
    assert.match(run.stdout, /VAULT_PRIVATE_KEY: igual/);
    assert.deepEqual(run.restarted, ["worker"]);
    assert.deepEqual(run.kubectl.filter((line) => / rollout | delete /.test(line)), [
      "-n braid rollout restart deployment/worker",
      "-n braid rollout status deployment/worker --timeout=1s",
    ]);
  });

  test("trocar a publica do vault reinicia so a API", () => {
    lab.setEnvironment("api_prod", { ...API, VAULT_PUBLIC_KEY: `${SENTINEL}-v2` });
    const run = lab.push();

    assert.equal(run.status, 0, run.all);
    assert.deepEqual(run.restarted, ["api"]);
  });

  test("mudar o limite reinicia so o worker, que o grava no agents.db: a API o le de la, sem reiniciar", () => {
    lab.setEnvironment("worker_prod", { ...WORKER, FREE_REQUEST_LIMIT: `${SENTINEL}-20` });
    const run = lab.push();

    assert.equal(run.status, 0, run.all);
    assert.deepEqual(run.restarted, ["worker"]);
    assert.deepEqual(lab.data("configmap", "api-config"), API);
  });

  test("se o servico nao fica pronto, diz qual foi, e repetir o comando o reinicia de novo", () => {
    lab.setEnvironment("worker_prod", { ...WORKER, VAULT_PRIVATE_KEY: `${SENTINEL}-v2` });
    lab.editCluster((state) => {
      state.stuck = ["worker"];
    });
    const failed = lab.push("worker");

    assert.equal(failed.status, 1, failed.all);
    assert.match(failed.stderr, /worker não ficou pronto/);

    lab.editCluster((state) => {
      state.stuck = [];
    });
    const again = lab.push("worker");

    assert.equal(again.status, 0, again.all);
    assert.match(again.stdout, /VAULT_PRIVATE_KEY: igual/);
    assert.deepEqual(again.restarted, ["worker"]);
    assert.deepEqual(lab.push("worker").restarted, []);
  });

  test("o auth que nao volta tambem e nomeado", () => {
    lab.setEnvironment("auth_prod", { AUTH_KEY_ENCRYPTION_KEY: `${SENTINEL}-v2` });
    lab.editCluster((state) => {
      state.stuck = ["auth"];
    });
    const run = lab.push("auth");

    assert.equal(run.status, 1, run.all);
    assert.match(run.stderr, /auth não ficou pronto/);
  });

  test("uma falha no meio do envio nao deixa objeto pela metade, e repetir o comando resolve", () => {
    lab.setEnvironment("worker_prod", { ...WORKER, FREE_MODEL: `${SENTINEL}-novo` });
    lab.editCluster((state) => {
      state.failWrite = "worker-secrets";
    });
    const failed = lab.push("worker");

    assert.equal(failed.status, 1, failed.all);
    assert.match(failed.stderr, /worker-secrets/);
    assert.equal(lab.data("secret", "worker-secrets").FREE_MODEL, WORKER.FREE_MODEL);

    lab.editCluster((state) => {
      state.failWrite = null;
    });
    const again = lab.push("worker");

    assert.equal(again.status, 0, again.all);
    assert.equal(lab.data("secret", "worker-secrets").FREE_MODEL, `${SENTINEL}-novo`);
    assert.deepEqual(again.restarted, ["worker"]);
  });
});

describe("conferencia da lista fechada", () => {
  const refused = (run, pattern) => {
    assert.equal(run.status, 1, run.all);
    assert.match(run.stderr, pattern);
    assert.deepEqual(run.ssh, []);
  };

  test("variavel que falta: diz o nome e o Environment, antes de abrir o SSH", () => {
    const { VAULT_PRIVATE_KEY: _out, ...rest } = WORKER;
    lab.setEnvironment("worker_prod", rest);
    refused(lab.push("worker"), /worker_prod: VAULT_PRIVATE_KEY falta/);
  });

  test("o modelo gratis posto na API sobra la: ele e so do worker", () => {
    lab.setEnvironment("api_prod", { ...API, FREE_MODEL: `${SENTINEL}-modelo`, FREE_REQUEST_LIMIT: `${SENTINEL}-limite` });
    refused(lab.push("api"), /api_prod: FREE_MODEL sobra[\s\S]*api_prod: FREE_REQUEST_LIMIT sobra/);
  });

  test("a publica do vault posta no worker sobra la", () => {
    lab.setEnvironment("worker_prod", { ...WORKER, VAULT_PUBLIC_KEY: `${SENTINEL}-publica` });
    refused(lab.push("worker"), /worker_prod: VAULT_PUBLIC_KEY sobra/);
  });

  test("variavel vazia", () => {
    lab.setEnvironment("auth_prod", { AUTH_KEY_ENCRYPTION_KEY: "" });
    refused(lab.push("auth"), /auth_prod: AUTH_KEY_ENCRYPTION_KEY está vazia/);
  });

  test("variavel que sobra, inclusive uma em transicao", () => {
    lab.setEnvironment("auth_prod", { ...AUTH, AUTH_INTERNAL_SERVICE_KEY: `${SENTINEL}-sobra` });
    refused(lab.push("auth"), /auth_prod: AUTH_INTERNAL_SERVICE_KEY sobra/);
  });

  test("com dois servicos, um problema no segundo impede o envio do primeiro", () => {
    lab.setEnvironment("worker_prod", {});
    const run = lab.push();

    refused(run, /worker_prod: FREE_REQUEST_LIMIT falta/);
    assert.equal(lab.object("secret", "auth-secrets"), undefined);
  });

  test("resposta que nao e a lista esperada e recusada sem ser mostrada", () => {
    for (const raw of [`${SENTINEL} nao e json`, JSON.stringify({ variaveis: [SENTINEL] }), JSON.stringify([{ value: SENTINEL }])]) {
      lab.setRawEnvironment("auth_prod", raw);
      refused(lab.push("auth"), /auth_prod.*resposta/);
    }
  });

  test("se o op falha, o comando para antes do SSH", () => {
    lab.setEnvironment("auth_prod", null);
    refused(lab.push("auth"), /auth_prod/);
  });
});

describe("leitura no 1Password", () => {
  test("uma versao do op anterior a 2.42.0 e recusada com a instrucao de atualizar", () => {
    lab.setOpVersion("2.41.9");
    const run = lab.push("auth");

    assert.equal(run.status, 1, run.all);
    assert.match(run.stderr, /2\.42\.0/);
    assert.match(run.stderr, /[Aa]tualize/);
    assert.deepEqual(run.reads, []);
    assert.deepEqual(run.ssh, []);
  });

  test("a leitura passa pela aprovacao no aplicativo: sem token de conta de servico, Connect ou sessao no terminal", () => {
    const run = lab.push("auth", {
      OP_SERVICE_ACCOUNT_TOKEN: "ops_token_de_teste",
      OP_CONNECT_HOST: "http://connect.local",
      OP_CONNECT_TOKEN: "connect",
      OP_SESSION_abc: "sessao",
    });

    assert.equal(run.status, 0, run.all);
    assert.ok(run.op.length > 0);
    for (const call of run.op) assert.deepEqual(call.env, { OP_BIOMETRIC_UNLOCK_ENABLED: "true" }, call.args.join(" "));
    // A autorizacao anterior do terminal e encerrada antes de ler, para o aplicativo perguntar de novo.
    const commands = run.op.map((call) => call.args[0]);
    assert.ok(commands.indexOf("signout") >= 0 && commands.indexOf("signout") < commands.indexOf("environment"), commands.join(" "));
    assert.deepEqual(run.op.find((call) => call.args[0] === "environment").args, ["environment", "secret", "list", "auth_prod", "--reveal", "--format=json"]);
  });
});

describe("acesso ao servidor", () => {
  test("sem o host SSH do dono configurado, para antes de ler o 1Password; nao ha padrao", () => {
    const run = lab.push("auth", { BRAID_VPS_ADMIN_HOST: "" });

    assert.equal(run.status, 1, run.all);
    assert.match(run.stderr, /BRAID_VPS_ADMIN_HOST/);
    assert.deepEqual(run.op, []);
    assert.deepEqual(run.ssh, []);
  });

  test("usa o host escolhido, sem terminal remoto e sem pedir senha", () => {
    const run = lab.push("auth", { BRAID_VPS_ADMIN_HOST: "meu-servidor" });

    assert.equal(run.status, 0, run.all);
    for (const line of run.ssh) assert.match(line, /^-o BatchMode=yes -- meu-servidor /, line);
  });

  test("um servico desconhecido e recusado", () => {
    const run = lab.push("mcp");

    assert.equal(run.status, 2, run.all);
    assert.match(run.stderr, /auth.*worker.*api/);
    assert.deepEqual(run.op, []);
  });
});

describe("cifra de Secrets do k3s", () => {
  test("ativa: sem aviso", () => {
    const run = lab.push("auth");
    assert.doesNotMatch(run.stderr, /cifra/);
  });

  test("desativada: avisa e envia mesmo assim", () => {
    lab.editCluster((state) => {
      state.encryption = "Encryption Status: Disabled, no configuration file found";
    });
    const run = lab.push("auth");

    assert.equal(run.status, 0, run.all);
    assert.match(run.stderr, /AVISO.*cifra de Secrets do k3s não está ativa/);
  });

  test("sem como conferir: avisa que nao conferiu", () => {
    lab.editCluster((state) => {
      state.encryption = null;
    });
    const run = lab.push("auth");

    assert.equal(run.status, 0, run.all);
    assert.match(run.stderr, /AVISO.*não consegui conferir a cifra/);
  });
});
