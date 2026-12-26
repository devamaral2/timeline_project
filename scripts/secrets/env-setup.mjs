#!/usr/bin/env node
/**
 * `pnpm secrets:env [dev|prod] [--arquivo <caminho>]`: escreve os pares de acesso aos Environments (token e id) a partir do
 * cofre `braid` do 1Password, onde ha um item por Environment (`Service Account Auth Token: auth_dev`, ...): o token no campo
 * `credential` e o id do Environment no `username`. Ninguem copia valor a mao.
 *
 * O acesso ao cofre e o token do item `braid_all`, em `BRAID_OP_SERVICE_ACCOUNT_TOKEN`; sem ele, o `op` pede a aprovacao no
 * aplicativo do 1Password. Esse token le os pares de producao e por isso nunca e gravado.
 *
 * `dev` (o padrao) escreve no arquivo que o `pnpm dev` e as worktrees leem. `prod` vai para um arquivo proprio: os pares de
 * producao usam os mesmos nomes e, no de desenvolvimento, fariam o `pnpm dev` abrir os Environments de producao.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { accessFile } from "../onepassword/access-file.mjs";
import { accessNames, accessPrefix } from "../onepassword/access.mjs";
import { checkOpVersion, opEnvironment, parseJson, run, Stop } from "./op.mjs";

const VAULT = "braid";
const TARGETS = { dev: ["auth_dev", "api_dev", "worker_dev"], prod: ["auth_prod", "api_prod", "worker_prod"] };
const TOKEN = "BRAID_OP_SERVICE_ACCOUNT_TOKEN";
const USAGE = "uso: pnpm secrets:env [dev|prod] [--arquivo <caminho>]. Sem argumento, dev.";

function parse(argv) {
  const args = argv.filter((argument) => argument !== "--");
  const at = args.indexOf("--arquivo");
  const [flag, path] = at >= 0 ? args.splice(at, 2) : [];
  const [target = "dev", ...rest] = args;
  if (!Object.hasOwn(TARGETS, target) || rest.length > 0 || (flag && !path)) throw new Stop(USAGE, 2);
  return { target, path };
}

/** O par de um Environment. O valor nunca aparece numa mensagem. */
function readPair(environment, env) {
  const title = `Service Account Auth Token: ${environment}`;
  const result = run("op", ["item", "get", title, "--vault", VAULT, "--format=json"], { env, stdio: ["inherit", "pipe", "pipe"] });
  if (result.status !== 0) {
    throw new Stop(`não consegui ler o item "${title}" no cofre ${VAULT} (o \`op\` saiu com ${result.status}). ${result.stderr.trim()}\nNada foi gravado.`);
  }
  const fields = parseJson(result.stdout)?.fields;
  const field = (id) => (Array.isArray(fields) ? String(fields.find((entry) => entry?.id === id)?.value ?? "").trim() : "");
  const token = field("credential");
  const id = field("username");
  if (!/^ops_[A-Za-z0-9_=+/.-]+$/.test(token) || !/^[A-Za-z0-9_-]+$/.test(id)) {
    throw new Stop(`"${title}": esperava o token (ops_…) em "credencial" e o id do Environment em "nome de usuário". Nada foi gravado.`);
  }
  const names = accessNames(accessPrefix(environment));
  return [
    [names.token, token],
    [names.environmentId, id],
  ];
}

/** Troca so as linhas dessas variaveis; o arquivo nasce legivel so pelo dono. */
function save(file, variables) {
  const names = new Set(variables.map(([name]) => name));
  const kept = existsSync(file)
    ? readFileSync(file, "utf8").split("\n").filter((line) => !names.has(line.match(/^\s*(?:export\s+)?([A-Za-z_]\w*)=/)?.[1]))
    : [];
  while (kept.at(-1)?.trim() === "") kept.pop();
  const text = [...kept, ...variables.map(([name, value]) => `export ${name}='${value}'`), ""].join("\n");
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(temporary, text, { flag: "wx", mode: 0o600 });
    chmodSync(temporary, 0o600);
    renameSync(temporary, file);
  } catch (cause) {
    rmSync(temporary, { force: true });
    throw new Stop(`não consegui gravar ${file} (${cause.code ?? cause.name}). Escolha outro caminho com --arquivo.`);
  }
}

function setup(argv) {
  const { target, path } = parse(argv);
  const devFile = accessFile(process.env);
  const file = resolve(path ?? (target === "dev" ? devFile : join(homedir(), ".config", "braid", "1password.prod.env")));
  if (target === "prod" && file === resolve(devFile)) {
    throw new Stop(`${file} é o arquivo do desenvolvimento: os pares de produção não vão para ele. Nada foi gravado.`);
  }
  const token = process.env[TOKEN]?.trim();
  const env = opEnvironment();
  checkOpVersion(env);
  if (token) Object.assign(env, { OP_SERVICE_ACCOUNT_TOKEN: token, OP_BIOMETRIC_UNLOCK_ENABLED: "false" });
  else run("op", ["signout"], { env, stdio: "ignore" });
  const variables = TARGETS[target].flatMap((environment) => readPair(environment, env));
  save(file, variables);
  console.log(`${file}\n${variables.map(([name]) => `  ${name}`).join("\n")}`);
  console.log(target === "dev" ? "Agora: rode `pnpm secrets:check`." : "O `pnpm dev` não lê este arquivo.");
}

try {
  setup(process.argv.slice(2));
} catch (cause) {
  console.error(cause instanceof Stop ? `[secrets:env] ${cause.message}` : `[secrets:env] erro inesperado (${cause?.name ?? "desconhecido"}).`);
  process.exit(cause instanceof Stop ? cause.status : 1);
}
