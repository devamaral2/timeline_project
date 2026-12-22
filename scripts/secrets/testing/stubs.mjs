// Os dubles do `secrets:push` e do `vault:setup`: o mesmo arquivo faz o papel de `op`, `kubectl` e `k3s`, conforme o primeiro argumento. O cofre
// (`vault.json`) e o cluster (`cluster.json`) sao os dois unicos lugares onde um valor pode estar.
import { appendFileSync, fstatSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const LAB = process.env.LAB_DIR;
const [program, ...args] = process.argv.slice(2);
const read = (file) => JSON.parse(readFileSync(join(LAB, file), "utf8"));
const save = (file, value) => writeFileSync(join(LAB, file), JSON.stringify(value));
const log = (entry) => appendFileSync(join(LAB, "calls.log"), `${JSON.stringify(entry)}\n`);
const fail = (message, code = 1) => {
  console.error(message);
  process.exit(code);
};

function op() {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.startsWith("OP_")));
  log({ program, args, env });
  const vault = read("vault.json");
  if (args[0] === "--version") return console.log(vault.version);
  if (args[0] === "signout") return;
  const command = args.slice(0, 3).join(" ");
  if (command === "environment secret create" || command === "environment secret edit") {
    // <verbo> NOME - --environment ALVO, com o valor na entrada padrao.
    const [name, stdinMarker, flag, target] = args.slice(3);
    const variables = vault.environments[target];
    if (stdinMarker !== "-" || flag !== "--environment" || !variables) fail("op: gravacao inesperada");
    // Como o `op` real: a entrada precisa ser um pipe. O `input` do Node chega como socket e e recusado.
    if (!fstatSync(0).isFIFO()) fail("[ERROR] Expected JSON on stdin but none was piped.");
    const { value } = JSON.parse(readFileSync(0, "utf8"));
    // O erro de verdade pode repetir o que recebeu.
    if (vault.failWrite === name) fail(`[ERROR] could not save ${value}`);
    if (command.endsWith("create") === name in variables) fail(`op: ${command} no estado errado`);
    variables[name] = value;
    return save("vault.json", vault);
  }
  if (command !== "environment secret list") fail(`op: comando inesperado`);
  const environment = vault.environments[args[3]];
  if (environment === null || environment === undefined) fail(`[ERROR] no Environment named ${args[3]}`);
  if (typeof environment === "string") return process.stdout.write(environment);
  console.log(JSON.stringify(Object.entries(environment).map(([name, value]) => ({ name, value, concealed: true }))));
}

function k3s() {
  log({ program, args });
  const { encryption } = read("cluster.json");
  if (args.join(" ") !== "secrets-encrypt status" || !encryption) fail("permission denied");
  console.log(encryption);
}

function kubectl() {
  log({ program, args });
  const state = read("cluster.json");
  const line = args.join(" ");
  if (args[0] !== "-n" || args[1] !== "braid") fail("kubectl: fora do namespace");
  const [verb, ...rest] = args.slice(2);
  const key = (kind, name) => `${kind.toLowerCase()}/${name}`;

  if (verb === "get" && rest[0] === "pods") {
    const app = rest[2].replace("app=", "");
    return console.log(JSON.stringify({ items: [state.pods[app]] }));
  }
  if (verb === "get") {
    const object = state.objects[key(rest[0], rest[1])];
    if (object) console.log(JSON.stringify(object));
    return;
  }
  if (verb === "create" || verb === "replace") {
    const object = JSON.parse(readFileSync(0, "utf8"));
    const target = key(object.kind, object.metadata.name);
    // O erro de verdade de um `kubectl` pode repetir o objeto recusado, com os valores.
    if (state.failWrite === object.metadata.name) fail(`error when writing "STDIN": ${JSON.stringify(object)}`);
    if (verb === "create" && state.objects[target]) fail("AlreadyExists");
    if (verb === "replace" && !state.objects[target]) fail("NotFound");
    state.objects[target] = object;
    return save("cluster.json", state);
  }
  if (verb === "annotate") {
    const object = state.objects[key(rest[0], rest[1])];
    delete object.metadata.annotations[rest[2].replace(/-$/, "")];
    return save("cluster.json", state);
  }
  if (verb === "exec") {
    const name = rest[rest.indexOf("-c") + 1];
    const container = state.pods.api.status.containerStatuses.find((status) => status.name === name);
    if (!line.endsWith("-- sh -c kill 1")) fail("kubectl exec inesperado");
    container.restartCount += 1;
    container.ready = !state.stuck.includes(name);
    save("cluster.json", state);
    // O container morre debaixo do `exec`: o kubectl costuma sair com erro.
    fail("command terminated with exit code 137", 137);
  }
  if (verb === "rollout") {
    const app = rest[1].replace("deployment/", "");
    if (rest[0] === "status" && state.stuck.includes(app)) fail("error: timed out waiting for the condition");
    return;
  }
  fail("kubectl: comando inesperado");
}

({ op, k3s, kubectl })[program]();
