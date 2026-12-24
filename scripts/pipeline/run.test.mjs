import assert from "node:assert/strict";
import test from "node:test";
import { deployCommand, GATE_GROUP_TITLES, gateGroups, planFor } from "./plan.mjs";
import { parseArgs, runGroups } from "./run.mjs";

const SHA = "a".repeat(40);

test("sem deploy anterior tudo roda", () => {
  const plan = planFor({ files: null });
  assert.equal(plan.mobileTests, true);
  assert.equal(plan.extension, true);
});

test("so o web de fora do mobile nao pede testes do mobile nem a extensao", () => {
  const plan = planFor({ files: ["apps/web/src/components/notes/sleep-night.tsx", "apps/api/src/main.ts"] });
  assert.equal(plan.mobileTests, false);
  assert.equal(plan.extension, false);
});

test("pastas do web que o gerador de fixtures importa pedem os testes do mobile", () => {
  assert.equal(planFor({ files: ["apps/web/src/lib/dates.ts"] }).mobileTests, true);
  assert.equal(planFor({ files: ["apps/web/src/components/tasks/row.tsx"] }).mobileTests, true);
  assert.equal(planFor({ files: ["apps/web/src/styles/globals.css"] }).mobileTests, true);
});

test("um prefixo parecido nao conta: apps/mobile-docs nao e apps/mobile", () => {
  assert.equal(planFor({ files: ["apps/mobile-docs/readme.md"] }).mobileTests, false);
});

test("contratos mudam o mobile e a extensao", () => {
  const plan = planFor({ files: ["packages/contracts/src/schemas.ts"] });
  assert.equal(plan.mobileTests, true);
  assert.equal(plan.extension, true);
});

test("o gate poe o barato antes e o e2e por ultimo", () => {
  const groups = gateGroups({ mobileTests: false }, { workers: 3, scriptsDir: "/s" });
  assert.deepEqual(groups.map((group) => group.map((step) => step.name)), [
    ["biome", "typecheck", "ops"],
    ["unit", "build"],
    ["integration"],
    ["e2e"],
  ]);
  assert.ok(groups[1][0].args.includes("--maxWorkers=3"));
  assert.equal(groups[1][1].args[0], "/s/../gate/slot.sh");
});

test("os testes saem com reporter que lista cada teste, nao com os scripts quietos que so imprimem 'Tests pass'", () => {
  const steps = Object.fromEntries(gateGroups({ mobileTests: false }, { workers: 3, scriptsDir: "/s" }).flat().map((step) => [step.name, step.args.join(" ")]));
  assert.match(steps.unit, /test:unit:log/);
  assert.match(steps.integration, /test:integration:log/);
  assert.match(steps.e2e, /\btest:e2e$/);
  assert.match(steps.ops, /\bops:test$/);
  for (const text of Object.values(steps)) assert.doesNotMatch(text, /:ai\b/);
});

test("os testes do mobile entram no primeiro grupo so quando o mobile mudou", () => {
  const withMobile = gateGroups({ mobileTests: true }, { workers: 3, scriptsDir: "/s" })[0].map((step) => step.name);
  assert.deepEqual(withMobile, ["biome", "typecheck", "ops", "mobile"]);
});

test("o deploy e o mesmo ssh do Actions e recusa SHA que nao e um commit inteiro", () => {
  const { command, args } = deployCommand({ host: "vps", sha: SHA });
  assert.equal(command, "ssh");
  assert.deepEqual(args.slice(-4), ["sudo", "-n", "/opt/braid/bin/braid-deploy", SHA]);
  assert.throws(() => deployCommand({ host: "vps", sha: "main; rm -rf /" }), /SHA invalido/);
});

test("parseArgs aceita as opcoes e recusa o que nao conhece", () => {
  assert.deepEqual(parseArgs(["--if-changed", "--gate-only"]), {
    ifChanged: true,
    dryRun: false,
    gateOnly: true,
    noDeploy: false,
    noApp: false,
    sha: "",
  });
  assert.equal(parseArgs(["--sha", SHA]).sha, SHA);
  assert.throws(() => parseArgs(["--sha", "abc"]), /40 caracteres/);
  assert.throws(() => parseArgs(["--deploy-agora"]), /desconhecido/);
});

test("os grupos da execucao listam de antemao todas as etapas que o pipeline vai rodar, e so elas", () => {
  const names = (options, plan = { mobileTests: false, extension: false }) =>
    runGroups(plan, { gateOnly: false, noDeploy: false, noApp: false, ...options }, { workers: 3, scriptsDir: "/s" }).map((group) =>
      group.steps.map((step) => step.name),
    );
  assert.deepEqual(names({}), [["install"], ["biome", "typecheck", "ops"], ["unit", "build"], ["integration"], ["e2e"], ["deploy", "apk-drive"]]);
  assert.deepEqual(names({}, { mobileTests: true, extension: true }).flat(), [
    "install", "biome", "typecheck", "ops", "mobile", "unit", "build", "integration", "e2e", "deploy", "apk-drive", "extensao",
  ]);
  assert.equal(names({ gateOnly: true }).length, 5, "sem publicacao em --gate-only");
  assert.deepEqual(names({ noApp: true }).at(-1), ["deploy"]);
  assert.deepEqual(names({ noDeploy: true }).at(-1), ["apk-drive"]);
  const soft = runGroups({ mobileTests: false, extension: true }, { noApp: false }, { workers: 1 }).at(-1).steps;
  assert.deepEqual(soft.map((step) => [step.name, Boolean(step.soft)]), [["deploy", false], ["apk-drive", true], ["extensao", true]]);
});

test("ha um titulo, com acento, para cada grupo do gate em todas as variacoes do plano", () => {
  for (const mobileTests of [false, true]) {
    const groups = gateGroups({ mobileTests }, { workers: 1, scriptsDir: "/s" });
    assert.equal(GATE_GROUP_TITLES.length, groups.length, `mobileTests=${mobileTests}`);
    const titles = runGroups({ mobileTests, extension: false }, { gateOnly: true }, { workers: 1 }).map((group) => group.title);
    assert.deepEqual(titles, ["Preparação", "Verificações", "Unit e build", "Integração", "E2E"]);
  }
  const full = runGroups({ mobileTests: false, extension: false }, {}, { workers: 1 });
  assert.equal(full.at(-1).title, "Publicação e deploy");
});
