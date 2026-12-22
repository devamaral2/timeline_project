#!/usr/bin/env node
/**
 * `pnpm vault:setup [dev] [prod]`: deixa o par do vault (ADR 0066) nos Environments do 1Password, cada chave no de quem a usa:
 * a privada em `worker_*`, a publica em `api_*`. Sem argumento, faz os dois.
 *
 * Pode ser repetido. A privada que ja existe nunca e trocada (trocar o par e outro roteiro, em docs/runbook/onepassword.md):
 * dela sai a publica, que e gravada se faltar ou se nao combinar.
 *
 * A privada existe so na memoria deste processo e na entrada e saida do `op`: nunca em argumento, arquivo ou tela.
 */
import { createPrivateKey, createPublicKey } from "node:crypto";
import { formatVersionedKey, parseVersionedKey } from "../../packages/vault/src/format.ts";
import { generateVaultKeyPair } from "../../packages/vault/src/keygen.ts";
import { checkOpVersion, opEnvironment, parseJson, run, Stop } from "./op.mjs";

const TARGETS = {
  dev: { api: "api_dev", worker: "worker_dev", next: "rode `pnpm secrets:check` e reinicie o `pnpm dev`." },
  prod: { api: "api_prod", worker: "worker_prod", next: "leve ao servidor com `pnpm secrets:push worker api`." },
};
const PRIVATE = "VAULT_PRIVATE_KEY";
const PUBLIC = "VAULT_PUBLIC_KEY";

function read(environment, env) {
  const result = run("op", ["environment", "secret", "list", environment, "--reveal", "--format=json"], {
    env,
    stdio: ["inherit", "pipe", "inherit"],
  });
  if (result.status !== 0) {
    throw new Stop(
      `não consegui ler o Environment ${environment} (o \`op\` saiu com ${result.status}). Confira se ele existe (no aplicativo: Developer > View Environments) e se a integração com o CLI está ligada (Settings > Developer). Nada foi gravado.`,
    );
  }
  const items = result.stdout.trim() === "" ? [] : parseJson(result.stdout);
  if (!Array.isArray(items) || !items.every((item) => typeof item?.name === "string" && typeof item?.value === "string")) {
    throw new Stop(`${environment}: o \`op\` devolveu uma resposta que não reconheço (esperava uma lista de nome e valor). Nada foi gravado.`);
  }
  return new Map(items.map(({ name, value }) => [name, value]));
}

/** O valor vai pela entrada padrao. A publica nao e segredo e fica visivel no aplicativo. */
function write(environment, name, value, { exists, concealed }, env) {
  const verb = exists ? "edit" : "create";
  // O `op` so le a entrada padrao de um pipe, e o `input` do Node chega como socket: o `cat` faz o pipe.
  const result = run("sh", ["-c", 'cat | op "$@"', "sh", "environment", "secret", verb, name, "-", "--environment", environment], {
    env,
    input: JSON.stringify({ value, concealed }),
    stdio: ["pipe", "ignore", "pipe"],
  });
  if (result.status !== 0) {
    const reason = result.stderr.replaceAll(value, "[oculto]").trim();
    throw new Stop(`não consegui gravar ${name} no ${environment} (o \`op\` saiu com ${result.status}). ${reason}\nRode o comando de novo: ele continua de onde parou.`);
  }
}

/** A publica de uma privada `vN:<PKCS8>`, no formato de `VAULT_PUBLIC_KEY`, ou `undefined` se o texto nao for uma privada do vault. */
function publicKeyOf(entry) {
  const parsed = parseVersionedKey(entry);
  if (!parsed) return undefined;
  try {
    const key = createPrivateKey({ key: parsed.der, format: "der", type: "pkcs8" });
    if (key.asymmetricKeyType !== "x25519") return undefined;
    return formatVersionedKey(parsed.version, createPublicKey(key).export({ format: "der", type: "spki" }));
  } catch {
    return undefined;
  }
}

/** O que gravar num ambiente. Nao grava nada: tudo e conferido antes da primeira gravacao. */
function planOf(target, env) {
  const { api, worker } = TARGETS[target];
  const workerNow = read(worker, env);
  const apiNow = read(api, env);
  const stored = (workerNow.get(PRIVATE) ?? "").trim();
  const published = (apiNow.get(PUBLIC) ?? "").trim();
  const pair = stored ? undefined : generateVaultKeyPair(1);
  const [current, previous] = (pair?.privateKey ?? stored).split(",");
  const publicKey = publicKeyOf(current);
  if (!publicKey) {
    throw new Stop(`${worker}: ${PRIVATE} não está no formato \`vN:…\`. Apague o valor no aplicativo do 1Password e rode de novo. Nada foi gravado.`);
  }
  // Com a atual e a anterior, ha uma troca do par em curso, e quem decide quando a publica muda e o roteiro dela.
  const rotating = previous !== undefined;
  const state = published === publicKey ? "igual" : rotating ? "troca em curso: não mexi" : published ? "trocada (não combinava com a privada)" : "criada";
  const writes = [];
  if (pair) writes.push([worker, PRIVATE, pair.privateKey, { exists: workerNow.has(PRIVATE), concealed: true }]);
  if (published !== publicKey && !rotating) writes.push([api, PUBLIC, publicKey, { exists: apiNow.has(PUBLIC), concealed: false }]);
  return {
    target,
    writes,
    lines: [`${worker} ${PRIVATE}: ${pair ? "criada" : "já existia, não mexi"}`, `${api} ${PUBLIC}: ${state}`],
  };
}

function setup(argv) {
  const asked = [...new Set(argv.filter((argument) => argument !== "--"))];
  if (asked.some((name) => !Object.hasOwn(TARGETS, name))) throw new Stop("uso: pnpm vault:setup [dev] [prod]. Sem argumento, faz os dois.", 2);
  const env = opEnvironment();
  checkOpVersion(env);
  run("op", ["signout"], { env, stdio: "ignore" });
  const plans = (asked.length > 0 ? asked : Object.keys(TARGETS)).map((target) => planOf(target, env));
  for (const { target, writes, lines } of plans) {
    for (const [environment, name, value, options] of writes) write(environment, name, value, options, env);
    console.log(`${target}\n${lines.map((line) => `  ${line}`).join("\n")}`);
    if (writes.length > 0) console.log(`  Agora: ${TARGETS[target].next}`);
  }
}

try {
  setup(process.argv.slice(2));
} catch (cause) {
  // Uma falha inesperada mostra so o tipo dela: a mensagem poderia trazer um pedaco do que estava na memoria.
  console.error(cause instanceof Stop ? `[vault:setup] ${cause.message}` : `[vault:setup] erro inesperado (${cause?.name ?? "desconhecido"}).`);
  process.exit(cause instanceof Stop ? cause.status : 1);
}
