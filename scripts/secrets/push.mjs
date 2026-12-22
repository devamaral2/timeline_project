#!/usr/bin/env node
/**
 * `pnpm secrets:push [auth] [worker] [api]` (ADR 0059): roda no computador do dono, le os Environments de producao pelo `op`, com a
 * aprovacao no aplicativo do 1Password, confere a lista fechada e entrega um Secret por servico ao cluster, pela entrada
 * padrao do SSH.
 *
 * A API e o worker vao sempre juntos: cada um tem o proprio Environment, com o modelo gratis e o limite nos dois.
 *
 * Um valor existe so na memoria deste processo e na entrada e saida do `op` e do `ssh`: nunca em argumento, arquivo ou
 * mensagem. Por isso nenhum erro daqui repete o que o `op`, o `kubectl` de gravacao ou o JSON trouxeram.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { divergentShared, ENVIRONMENTS } from "../onepassword/environments.mjs";

const SERVICES = {
  auth: {
    environment: "auth_prod",
    objects: [{ kind: "Secret", name: "auth-secrets", keys: ENVIRONMENTS.auth_prod, restarts: "auth" }],
  },
  worker: {
    environment: "worker_prod",
    objects: [{ kind: "Secret", name: "worker-secrets", keys: ENVIRONMENTS.worker_prod, restarts: "worker" }],
  },
  // A API nao tem segredo: o que ela le vai num ConfigMap dela. Vem depois do worker: numa troca do vault, ele ganha a privada antes.
  api: {
    environment: "api_prod",
    objects: [{ kind: "ConfigMap", name: "api-config", keys: ENVIRONMENTS.api_prod, restarts: "api" }],
  },
};
/** Com valores em comum, pedir um envia os dois: o cluster nunca fica com o valor novo num e o antigo no outro. */
const TOGETHER = ["worker", "api"];
const MIN_OP = [2, 42, 0];
const HOST_VARIABLE = "BRAID_VPS_ADMIN_HOST";
const KUBECTL = "KUBECONFIG=/etc/rancher/k3s/k3s.yaml kubectl -n braid";
/** Fica no objeto ate o servico dele voltar: um envio que falhou no meio reinicia ao ser repetido. Nao leva valor nenhum. */
const PENDING = "braid.dev/reinicio-pendente";

/** Uma parada esperada: a mensagem e mostrada como esta, e por isso nunca leva um valor. */
class Stop extends Error {
  constructor(message, status = 1) {
    super(message);
    this.status = status;
  }
}

const seconds = (name, fallback) => Number(process.env[name]) || fallback;
const WAIT_SECONDS = seconds("BRAID_SECRETS_WAIT_SECONDS", 300);
const POLL_SECONDS = seconds("BRAID_SECRETS_POLL_SECONDS", 3);

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: "utf8", ...options });
  if (result.error) throw new Stop(`não consegui rodar \`${command}\` (${result.error.code ?? result.error.name}).`);
  return result;
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    // A mensagem do JSON.parse repete um trecho do texto, que pode ser um valor.
    return undefined;
  }
}

/** O `op` so com o aplicativo do 1Password: um token de conta de servico, o Connect ou uma sessao do terminal nao pedem aprovacao. */
function opEnvironment() {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !/^OP_(SERVICE_ACCOUNT_TOKEN|CONNECT_HOST|CONNECT_TOKEN|SESSION.*)$/.test(name)),
  );
  return { ...env, OP_BIOMETRIC_UNLOCK_ENABLED: "true" };
}

function checkOpVersion(env) {
  const version = run("op", ["--version"], { env }).stdout?.trim() ?? "";
  const parts = version.match(/^(\d+)\.(\d+)\.(\d+)/)?.slice(1).map(Number);
  const older = !parts || MIN_OP.reduce((order, minimum, index) => order || Math.sign(parts[index] - minimum), 0) < 0;
  if (older) {
    throw new Stop(
      `o \`op\` daqui é ${version || "de versão desconhecida"} e o envio precisa da ${MIN_OP.join(".")} ou mais nova. Atualize o 1Password CLI (https://www.1password.dev/cli/get-started) e rode de novo.`,
    );
  }
}

function readEnvironment(name, env) {
  const result = run("op", ["environment", "secret", "list", name, "--reveal", "--format=json"], {
    env,
    stdio: ["inherit", "pipe", "inherit"],
  });
  if (result.status !== 0) throw new Stop(`não consegui ler o Environment ${name} (o \`op\` saiu com ${result.status}). Nada foi enviado.`);
  const items = parseJson(result.stdout);
  if (!Array.isArray(items) || !items.every((item) => typeof item?.name === "string" && typeof item?.value === "string")) {
    throw new Stop(`${name}: o \`op\` devolveu uma resposta que não reconheço (esperava uma lista de nome e valor). Nada foi enviado.`);
  }
  return items;
}

/** O que falta, sobra, esta vazio ou repetido em relacao a lista fechada: so nomes. */
function problemsOf(environment, items) {
  const expected = ENVIRONMENTS[environment];
  const values = new Map(items.map(({ name, value }) => [name, value]));
  const names = items.map(({ name }) => name);
  return [
    ...expected.filter((name) => !values.has(name)).map((name) => `${name} falta`),
    ...expected.filter((name) => values.has(name) && values.get(name).trim() === "").map((name) => `${name} está vazia`),
    ...[...values.keys()].filter((name) => !expected.includes(name)).map((name) => `${name} sobra`),
    ...new Set(names.filter((name, index) => names.indexOf(name) !== index).map((name) => `${name} aparece mais de uma vez`)),
  ].map((problem) => `${environment}: ${problem}`);
}

/** Le os Environments pedidos; com um problema em qualquer um, nada segue. */
function readValues(services) {
  const env = opEnvironment();
  checkOpVersion(env);
  // Encerra a autorizacao que este terminal ja tenha, para o aplicativo perguntar de novo. Sem autorizacao, o `op` so reclama.
  run("op", ["signout"], { env, stdio: "ignore" });
  const read = services.map((service) => [service, readEnvironment(SERVICES[service].environment, env)]);
  const problems = read.flatMap(([service, items]) => problemsOf(SERVICES[service].environment, items));
  const values = new Map(read.map(([service, items]) => [service, new Map(items.map(({ name, value }) => [name, value]))]));
  if (problems.length === 0 && values.has("api")) {
    problems.push(...divergentShared(values.get("api"), values.get("worker")).map((name) => `api_prod e worker_prod: ${name} tem valores diferentes`));
  }
  if (problems.length > 0) {
    throw new Stop(`os Environments não batem com a lista fechada (scripts/onepassword/environments.mjs); nada foi enviado:\n- ${problems.join("\n- ")}`);
  }
  return values;
}

function sshHost(file = new URL("../../.env.local", import.meta.url)) {
  const local = () => (existsSync(file) ? readFileSync(file, "utf8").match(new RegExp(`^${HOST_VARIABLE}=(.*)$`, "m"))?.[1] : undefined);
  const host = (process.env[HOST_VARIABLE] ?? local() ?? "").trim();
  if (!host) {
    throw new Stop(
      `defina ${HOST_VARIABLE} com o Host SSH do seu usuário no servidor (o alias do ~/.ssh/config), no shell ou no .env.local. Não há padrão.`,
    );
  }
  return host;
}

function server(host) {
  /** `input` vai pela entrada padrao. Com `private`, o erro remoto e capturado e nunca mostrado: ele pode repetir o objeto. */
  const ssh = (remote, { input, private: hidden = false } = {}) =>
    run("ssh", ["-o", "BatchMode=yes", "--", host, remote], {
      input,
      stdio: [input === undefined ? "ignore" : "pipe", "pipe", hidden ? "pipe" : "inherit"],
    });

  const read = (remote, what) => {
    const result = ssh(remote);
    if (result.status !== 0) throw new Stop(`não consegui ler ${what} no servidor (o ssh saiu com ${result.status}).`);
    return result.stdout;
  };

  /** O objeto que esta no cluster, ou `undefined` se nao existe. */
  const current = ({ kind, name }) => {
    const text = read(`${KUBECTL} get ${kind.toLowerCase()} ${name} --ignore-not-found -o json`, `o ${kind} ${name}`).trim();
    if (!text) return undefined;
    const object = parseJson(text);
    if (!object) throw new Stop(`o servidor devolveu o ${kind} ${name} num formato que não reconheço.`);
    const data = object.data ?? {};
    return {
      pending: PENDING in (object.metadata?.annotations ?? {}),
      data: new Map(Object.entries(data).map(([key, value]) => [key, kind === "Secret" ? Buffer.from(value, "base64").toString("utf8") : value])),
    };
  };

  /** Cria ou troca o objeto inteiro numa chamada so. Sem `kubectl apply`, que anota o conteudo no proprio objeto. */
  const write = ({ kind, name }, values, exists) => {
    const encode = (value) => (kind === "Secret" ? Buffer.from(value, "utf8").toString("base64") : value);
    const object = {
      apiVersion: "v1",
      kind,
      metadata: { name, namespace: "braid", annotations: { [PENDING]: "sim" } },
      ...(kind === "Secret" ? { type: "Opaque" } : {}),
      data: Object.fromEntries([...values].map(([key, value]) => [key, encode(value)])),
    };
    const result = ssh(`${KUBECTL} ${exists ? "replace" : "create"} -f -`, { input: JSON.stringify(object), private: true });
    if (result.status !== 0) {
      throw new Stop(
        `não consegui gravar o ${kind} ${name} (saiu com ${result.status}); o erro não é mostrado porque pode repetir os valores. Nenhum objeto fica pela metade: rode o comando de novo.`,
      );
    }
  };

  const done = ({ kind, name }) => {
    const result = ssh(`${KUBECTL} annotate ${kind.toLowerCase()} ${name} ${PENDING}-`);
    if (result.status !== 0) console.error(`AVISO: o ${name} ficou marcado como pendente; o próximo envio reinicia o serviço dele de novo.`);
  };

  /** O container do pod da API: quantas vezes reiniciou e se esta pronto. */
  const container = (name) => {
    const result = ssh(`${KUBECTL} get pods -l app=api -o json`);
    const pod = parseJson(result.stdout ?? "")?.items?.find((item) => !item.metadata.deletionTimestamp);
    const status = pod?.status?.containerStatuses?.find((item) => item.name === name);
    if (!status || !/^[a-z0-9.-]+$/.test(pod.metadata.name)) return undefined;
    return { pod: pod.metadata.name, restarts: status.restartCount, ready: status.ready };
  };

  const restart = {
    auth: () =>
      ssh(`${KUBECTL} rollout restart deployment/auth`).status === 0 &&
      ssh(`${KUBECTL} rollout status deployment/auth --timeout=${Math.ceil(WAIT_SECONDS)}s`).status === 0,
  };
  // A API e o worker dividem o pod: encerrar o processo 1 do container faz o kubelet recriar so ele, que le o Secret e o
  // ConfigMap de novo. Um `rollout restart` derrubaria os dois.
  for (const name of ["api", "worker"]) {
    restart[name] = async () => {
      const before = container(name);
      if (!before) return false;
      // O container morre debaixo do `exec`, que pode sair com erro: quem decide e a contagem de reinicios.
      ssh(`${KUBECTL} exec pod/${before.pod} -c ${name} -- sh -c 'kill 1'`, { private: true });
      const deadline = Date.now() + WAIT_SECONDS * 1000;
      do {
        await sleep(POLL_SECONDS * 1000);
        const now = container(name);
        if (now?.ready && (now.pod !== before.pod || now.restarts > before.restarts)) return true;
      } while (Date.now() < deadline);
      return false;
    };
  }

  const checkEncryption = () => {
    const { stdout = "" } = ssh("k3s secrets-encrypt status 2>/dev/null || sudo -n k3s secrets-encrypt status 2>/dev/null", { private: true });
    if (/Encryption Status:\s*Enabled/i.test(stdout)) return;
    console.error(
      /Encryption Status:\s*Disabled/i.test(stdout)
        ? "AVISO: a cifra de Secrets do k3s não está ativa no servidor; os valores ficam em claro no disco dele. Veja docs/runbook/onepassword.md."
        : "AVISO: não consegui conferir a cifra de Secrets do k3s. Confira no servidor com `sudo k3s secrets-encrypt status`.",
    );
  };

  return { current, write, done, restart, checkEncryption };
}

/** Novo, trocado ou igual, por nome; `removido` e o que esta no cluster e saiu da lista. */
function compare(values, now) {
  const status = [...values].map(([key, value]) => {
    if (!now?.data.has(key)) return [key, "novo"];
    return [key, now.data.get(key) === value ? "igual" : "trocado"];
  });
  const removed = [...(now?.data.keys() ?? [])].filter((key) => !values.has(key)).map((key) => [key, "removido"]);
  return [...status, ...removed];
}

async function push(argv) {
  const asked = [...new Set(argv.filter((argument) => argument !== "--"))];
  if (asked.some((name) => !Object.hasOwn(SERVICES, name))) {
    throw new Stop(`uso: pnpm secrets:push [${Object.keys(SERVICES).join("] [")}]. Sem serviço, envia todos.`, 2);
  }
  const together = asked.some((name) => TOGETHER.includes(name));
  const services = Object.keys(SERVICES).filter((name) => asked.length === 0 || asked.includes(name) || (together && TOGETHER.includes(name)));
  const host = sshHost();
  const values = readValues(services);

  const cluster = server(host);
  const plan = services.flatMap((service) =>
    SERVICES[service].objects.map((object) => {
      const desired = new Map(object.keys.map((key) => [key, values.get(service).get(key)]));
      const now = cluster.current(object);
      const status = compare(desired, now);
      const changed = !now || status.some(([, state]) => state !== "igual");
      return { object, service, desired, status, changed, exists: Boolean(now), restart: changed || now.pending };
    }),
  );
  cluster.checkEncryption();

  for (const { object, service, status } of plan) {
    console.log(`${SERVICES[service].environment} -> ${object.kind} ${object.name}`);
    for (const [key, state] of status) console.log(`  ${key}: ${state}`);
  }

  if (!plan.some((item) => item.restart)) return console.log("Nada mudou: nada foi gravado nem reiniciado.");

  // Tudo gravado antes do primeiro reinicio: o que reiniciar ja encontra o conjunto novo.
  for (const item of plan.filter(({ changed }) => changed)) cluster.write(item.object, item.desired, item.exists);

  const failed = [];
  for (const { object } of plan.filter((item) => item.restart)) {
    console.log(`Reiniciando ${object.restarts}...`);
    if (await cluster.restart[object.restarts]()) {
      cluster.done(object);
      console.log(`${object.restarts} pronto.`);
    } else failed.push(object.restarts);
  }
  if (failed.length > 0) {
    throw new Stop(
      `${failed.map((name) => `${name} não ficou pronto`).join("; ")}. Os valores já estão no cluster: veja \`kubectl -n braid get pods\` no servidor e rode o comando de novo para reiniciar.`,
    );
  }
}

try {
  await push(process.argv.slice(2));
} catch (cause) {
  // Uma falha inesperada mostra so o tipo dela: a mensagem poderia trazer um pedaco do que estava na memoria.
  console.error(cause instanceof Stop ? `[secrets:push] ${cause.message}` : `[secrets:push] erro inesperado (${cause?.name ?? "desconhecido"}).`);
  process.exit(cause instanceof Stop ? cause.status : 1);
}
