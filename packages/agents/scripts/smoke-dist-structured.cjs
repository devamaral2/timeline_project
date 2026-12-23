#!/usr/bin/env node
/**
 * Teste de fumaca do `dist` para a chamada estruturada e o catalogo (fatia S04). Fica num arquivo a parte do
 * `smoke-dist.cjs`, no mesmo molde: o vitest resolve o fonte e esconde o que so quebra no `node` de verdade (o
 * repositorio e CommonJS, o pi so existe em ESM). Dois processos separados contra o `dist`:
 *
 *   catalog     carrega `@repo/agents/catalog` com um hook que PROIBE resolver qualquer `@earendil-works/*`, monta as
 *               opcoes do seletor (a lista do OpenRouter por uma porta HTTP de mentira) e confere a escolha;
 *   structured  carrega `@repo/agents`, roda `completeStructured` (zod + pi por import()) no provedor roteirizado do
 *               pi, com uma resposta invalida corrigida na segunda tentativa.
 *
 * Sem argumentos, orquestra os dois. `--dist <pasta>` usa um `dist` em outro lugar; sem ele, usa o nome do pacote, o
 * que prova o mapa `exports` (`@repo/agents/catalog`).
 */
const { spawnSync } = require("node:child_process");
const { readFileSync } = require("node:fs");
const { join, resolve } = require("node:path");
const assert = require("node:assert/strict");

const args = process.argv.slice(2);
const distIndex = args.indexOf("--dist");
const dist = distIndex >= 0 ? resolve(args[distIndex + 1]) : undefined;
const mode = args.find((arg, index) => !arg.startsWith("--") && args[index - 1] !== "--dist");

const load = (entry) => require(dist ? join(dist, `${entry}.js`) : entry === "catalog" ? "@repo/agents/catalog" : "@repo/agents");

async function catalog() {
  const { registerHooks } = require("node:module");
  const loaded = [];
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier.startsWith("@earendil-works/") || specifier === "zod") loaded.push(specifier);
      return nextResolve(specifier, context);
    },
  });
  const agents = load("catalog");
  const http = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ data: [{ id: "x-ai/grok-4.7", name: "Grok 4.7", supported_parameters: ["tools"] }] }),
  });
  const lists = new agents.CatalogModelLists(http);
  const keys = { anthropic: "a", openrouter: "o" };
  const options = await agents.modelOptions(keys, lists);
  assert.deepEqual(
    options.providers.map((provider) => provider.id),
    ["anthropic", "openrouter"],
  );
  assert.deepEqual(options.default, { provider: "anthropic", model: "claude-haiku-5-5", effort: "medium" });
  assert.deepEqual(options.providers[1].models, [{ id: "x-ai/grok-4.7", name: "Grok 4.7" }]);
  assert.equal(await agents.selectionProblem({ provider: "openrouter", model: "x-ai/grok-4.7", effort: "max" }, keys, lists), undefined);
  assert.equal(agents.thinkingLevelFor("max", ["off", "low", "high", "xhigh", "max"]), "max");
  assert.equal(agents.thinkingLevelFor("max", ["off", "low", "high"]), "high");
  assert.deepEqual(loaded, [], `o catalogo carregou ${loaded.join(", ")}`);
  console.log("catalog: ok (nem o pi nem o zod resolvidos)");
}

async function structured() {
  const agents = load("index");
  const { z } = require("zod");
  const pi = await agents.loadPi();
  const faux = pi.ai.fauxProvider();
  const models = pi.ai.createModels();
  models.setProvider(faux.provider);
  faux.setResponses([
    pi.ai.fauxAssistantMessage([pi.ai.fauxToolCall("respond", { destination: "agenda", confidence: 9 })], { stopReason: "toolUse" }),
    pi.ai.fauxAssistantMessage([pi.ai.fauxToolCall("respond", { destination: "agenda", confidence: 0.8 })], { stopReason: "toolUse" }),
  ]);
  const result = await agents.completeStructured({
    model: { model: faux.getModel(), streamFn: models.streamSimple.bind(models) },
    system: "Classifique.",
    messages: [{ role: "user", content: "marque dentista" }],
    schema: z.object({ destination: z.string(), confidence: z.number().max(1) }),
  });
  assert.deepEqual(result.value, { destination: "agenda", confidence: 0.8 });
  assert.equal(result.attempts, 2);
  console.log("structured: ok (zod e pi por import() dentro do CommonJS)");
}

function orchestrate() {
  const root = dist ?? join(__dirname, "..", "dist");
  const source = readFileSync(join(root, "catalog.js"), "utf8") + readFileSync(join(root, "model-catalog.js"), "utf8");
  assert.ok(!/require\(["'](@earendil-works|zod)/.test(source), "o catalogo tem require() do pi ou do zod");
  for (const step of ["catalog", "structured"]) {
    const result = spawnSync(process.execPath, [__filename, step, ...(dist ? ["--dist", dist] : [])], {
      cwd: resolve(__dirname, ".."),
      stdio: "inherit",
    });
    if (result.status !== 0) process.exit(result.status ?? 1);
  }
  console.log("smoke-dist-structured: ok");
}

const steps = { catalog, structured };
if (mode) {
  steps[mode]().catch((error) => {
    console.error(error);
    process.exit(1);
  });
} else {
  orchestrate();
}
