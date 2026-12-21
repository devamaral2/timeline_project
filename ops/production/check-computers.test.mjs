// Roda o check-computers.sh de verdade contra um kubectl de mentira, que responde como o cluster responderia em cada cenario.
// Nada aqui toca um cluster.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "check-computers.sh");
const BOX_A = `box-${"a".repeat(24)}`;
const BOX_B = `box-${"b".repeat(24)}`;
const MIB = 1024 * 1024;

const KUBECTL = `#!/usr/bin/env node
const fs = require("node:fs");
const root = process.env.STUB_ROOT;
const scenario = JSON.parse(fs.readFileSync(root + "/scenario.json", "utf8"));
const args = process.argv.slice(2);
const line = args.join(" ");
const after = args.indexOf("--");
const command = after < 0 ? [] : args.slice(after + 1);
fs.appendFileSync(root + "/calls.log", JSON.stringify(line) + "\\n");
const say = (text) => process.stdout.write(text + "\\n");
const exit = (code) => process.exit(code);
const boxes = { "braid-check-a": "${BOX_A}", "braid-check-b": "${BOX_B}" };

if (line.includes("rollout status")) exit(scenario.controllerUp ? 0 : 1);
if (line.startsWith("get namespace")) say(scenario.enforce);
else if (line.includes("--dry-run=server")) {
  if (!fs.readFileSync(0, "utf8").includes("privileged: true")) exit(2);
  if (scenario.privilegedRefused) { process.stderr.write('pods is forbidden: violates PodSecurity "restricted:latest"'); exit(1); }
  say("pod/braid-check-privileged created (server dry run)");
} else if (command[1] === "apps/box-controller/dist/check-computer.cli.js") {
  const [, , operation, id] = command;
  if (operation === "create" && scenario.createFails.includes(id)) exit(1);
  if (operation === "delete" && scenario.deleteFails.includes(id)) exit(1);
  say(boxes[id]);
} else if (command[0] === "node" && command[1] === "-e") {
  fs.writeFileSync(root + "/probe.js", command[2]);
  const from = args.find((arg) => arg.startsWith("deploy/")).slice("deploy/".length);
  const source = from === "${BOX_A}" ? "computador" : from;
  const target = command[3] + ":" + command[4];
  const state = scenario.probes[source + ">" + target] ?? (source !== "computador" || target === "1.1.1.1:443" ? "ABERTA" : "FECHADA");
  if (state === "EXEC_FALHA") exit(1);
  say(state);
} else if (command[0] === "sh" && command[2].includes("CapEff")) say(scenario.facts.join("\\n"));
else if (command[0] === "sh" && command[2].includes(".braid-check-disk")) {
  if (scenario.disk === "enforced") { say("dd: error writing '/workspace/.braid-check-disk': No space left on device"); exit(1); }
  if (scenario.disk === "other") { say("dd: failed to open: Permission denied"); exit(1); }
  say("448+0 records out");
} else if (command[0] === "stat") say(String(scenario.written));
else if (command[0] === "rm") exit(0);
else if (command[0] === "sh" && command[2].includes(".braid-check-other")) exit(scenario.otherCanWrite ? 0 : 1);
else if (line.includes("get pods")) say("10.42.0.50");
else if (line.startsWith("get nodes")) say(scenario.nodeIps);
else if (line.includes("get pvc ${BOX_A}-workspace")) say(line.includes("storageClassName") ? scenario.class : "384Mi");
else if (line.startsWith("get storageclass")) say(scenario.provisioner);
else if (line.includes("get pvc")) say(scenario.claims.join("\\n"));
else { process.stderr.write("chamada inesperada: " + line); exit(3); }
`;

const HEALTHY = {
  controllerUp: true,
  enforce: "restricted",
  privilegedRefused: true,
  createFails: [],
  deleteFails: [],
  probes: {},
  facts: ["1000", "CapEff:\t0000000000000000", "NoNewPrivs:\t1", "Seccomp:\t2", "RAIZ_SO_LEITURA"],
  disk: "enforced",
  written: 370 * MIB,
  otherCanWrite: true,
  nodeIps: "203.0.113.7",
  class: "com-cota",
  provisioner: "exemplo.io/cota",
  claims: [`${BOX_A}-workspace com-cota`, "box-de-alguem-workspace com-cota"],
};

describe("check-computers.sh com um cluster de mentira", () => {
  let root;
  let bin;

  before(() => {
    root = mkdtempSync(join(tmpdir(), "check-computers-"));
    bin = join(root, "bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "kubectl"), KUBECTL);
    chmodSync(join(bin, "kubectl"), 0o755);
  });
  after(() => rmSync(root, { recursive: true, force: true }));

  const check = (change = {}) => {
    writeFileSync(join(root, "scenario.json"), JSON.stringify({ ...HEALTHY, ...change }));
    rmSync(join(root, "calls.log"), { force: true });
    const run = spawnSync("bash", [SCRIPT], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, STUB_ROOT: root, CHECK_RETRY_DELAY: "0" },
    });
    const calls = readFileSync(join(root, "calls.log"), "utf8").split("\n").filter(Boolean).map((entry) => JSON.parse(entry));
    return { status: run.status, output: run.stdout + run.stderr, calls };
  };
  const deleted = ({ calls }) => ["braid-check-a", "braid-check-b"].filter((id) => calls.some((call) => call.endsWith(`check-computer.cli.js delete ${id}`)));
  const failsWith = (result, message) => {
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, message);
    assert.doesNotMatch(result.output, /Conferencia dos computadores: passou/);
  };

  test("com tudo certo passa, prova cada bloqueio dos dois lados e apaga os dois computadores de teste", () => {
    const result = check();

    assert.equal(result.status, 0, result.output);
    assert.match(result.output, /Conferencia dos computadores: passou/);
    assert.doesNotMatch(result.output, /FALHA/);
    assert.deepEqual(deleted(result), ["braid-check-a", "braid-check-b"]);
    const targets = [
      "api.braid.svc.cluster.local 3001",
      "auth.braid.svc.cluster.local 3002",
      "mcp.braid.svc.cluster.local 3003",
      "web.braid.svc.cluster.local 3000",
      "box-controller.braid.svc.cluster.local 3810",
      "kubernetes.default.svc.cluster.local 443",
      `${BOX_B}.braid-boxes.svc.cluster.local 3800`,
      "10.42.0.50 3800",
      "203.0.113.7 6443",
      "203.0.113.7 10250",
    ];
    for (const target of targets) {
      const probes = result.calls.filter((call) => call.includes(" -- node -e ") && call.endsWith(target));
      assert.ok(probes.some((call) => call.includes(`deploy/${BOX_A} `)), `do computador: ${target}`);
      assert.ok(probes.some((call) => !call.includes(`deploy/${BOX_A} `)), `de quem pode, antes: ${target}`);
    }
  });

  test("escrever alem do limite e aceito: falha com a classe, o provisionador e onde estao as opcoes, sem mudar nada", () => {
    const result = check({ disk: "open", class: "local-path", provisioner: "rancher.io/local-path", claims: [] });

    failsWith(result, /limite de disco NAO e aplicado/);
    assert.match(result.output, /local-path.*rancher\.io\/local-path/);
    assert.match(result.output, /escolha.*sua.*docs\/runbook\/agent-box\.md/);
    assert.deepEqual(deleted(result), ["braid-check-a", "braid-check-b"]);
    assert.ok(!result.calls.some((call) => /\b(apply|patch|replace|edit|label)\b/.test(call) && !call.includes("exec")));
  });

  test("o volume aceitou mais que o declarado, o erro foi outro, ou os outros ficaram sem espaco: nada disso prova o limite", () => {
    failsWith(check({ written: 440 * MIB }), /limite de disco NAO e aplicado/);
    failsWith(check({ disk: "other" }), /nao deu para provar o limite de disco/);
    failsWith(check({ otherCanWrite: false }), /tirou espaco dos outros/);
    failsWith(check({ claims: ["box-antigo-workspace local-path"] }), /box-antigo-workspace/);
  });

  test("o computador que alcanca um servico interno ou outro computador falha", () => {
    for (const target of ["api.braid.svc.cluster.local:3001", `${BOX_B}.braid-boxes.svc.cluster.local:3800`, "203.0.113.7:6443"]) {
      failsWith(check({ probes: { [`computador>${target}`]: "ABERTA" } }), /o computador ALCANCA/);
    }
  });

  test("porta fechada so vale com prova: sem o alvo no ar, sem exec, sem DNS ou sem internet, a conferencia falha", () => {
    failsWith(check({ probes: { "auth>api.braid.svc.cluster.local:3001": "FECHADA" } }), /nao deu para provar.*nao respondeu/);
    failsWith(check({ probes: { "computador>api.braid.svc.cluster.local:3001": "EXEC_FALHA" } }), /nao deu para provar o bloqueio/);
    failsWith(check({ probes: { "computador>api.braid.svc.cluster.local:3001": "SEM_DNS" } }), /nao deu para provar o bloqueio/);
    failsWith(check({ probes: { "computador>1.1.1.1:443": "FECHADA" } }), /nao alcanca a internet/);
  });

  test("o perfil restricted precisa estar valendo, no cluster e dentro do computador", () => {
    failsWith(check({ privilegedRefused: false }), /nao recusou um pod privilegiado/);
    failsWith(check({ enforce: "baseline" }), /nao exige restricted/);
    for (const [index, value] of [[0, "0"], [1, "CapEff:\t00000000a80425fb"], [2, "NoNewPrivs:\t0"], [3, "Seccomp:\t0"], [4, "RAIZ_GRAVAVEL"]]) {
      failsWith(check({ facts: HEALTHY.facts.map((fact, at) => (at === index ? value : fact)) }), /dentro do computador/);
    }
  });

  test("apaga os computadores de teste tambem quando um deles nao sobe", () => {
    const result = check({ createFails: ["braid-check-b"] });

    failsWith(result, /braid-check-b nao subiu/);
    assert.deepEqual(deleted(result), ["braid-check-a", "braid-check-b"]);
  });

  test("o que nao deu para apagar aparece com o comando para o dono rodar", () => {
    failsWith(check({ deleteFails: ["braid-check-a"] }), /check-computer\.cli\.js delete braid-check-a/);
  });

  test("sem o controlador no ar nao cria nada", () => {
    const result = check({ controllerUp: false });

    failsWith(result, /box-controller nao esta no ar/);
    assert.ok(!result.calls.some((call) => call.includes("check-computer.cli.js")));
  });

  test("a sonda de porta responde ABERTA, FECHADA ou SEM_DNS de verdade", async () => {
    check();
    const probe = readFileSync(join(root, "probe.js"), "utf8");
    const server = createServer((socket) => socket.end());
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const port = String(server.address().port);
    const ask = (host, at) =>
      new Promise((done) => {
        const child = spawn("node", ["-e", probe, host, at]);
        let out = "";
        child.stdout.on("data", (chunk) => (out += chunk));
        child.on("close", () => done(out.trim()));
      });

    assert.equal(await ask("127.0.0.1", port), "ABERTA");
    await new Promise((done) => server.close(done));
    assert.equal(await ask("127.0.0.1", port), "FECHADA");
    assert.equal(await ask("nao-existe.invalid", "80"), "SEM_DNS");
  });
});
