// O agente geral roda no worker, que mora no pod da API (ADR 0050). Este teste confere a fiacao dos manifestos: o pod da API recebe
// o endereco do box e o do MCP do app, e o box so aceita entrada vinda do pod da API, na porta em que escuta.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (path) => readFileSync(join(ROOT, path), "utf8");
const apps = read("ops/production/apps.template.yaml");
const box = read("ops/production/agent-box.yaml");

/** O valor literal de uma variavel do container da API (`- {name: X, value: ...}`). */
const envOf = (name) => apps.match(new RegExp(`\\{name: ${name}, value: ([^}\\s]+)\\}`))?.[1];

test("o pod da API recebe o endereco interno do box na porta em que ele escuta", () => {
  const port = read("apps/agent-box/Dockerfile").match(/^ENV AGENT_BOX_PORT=(\d+)$/m)?.[1];
  assert.ok(port, "o Dockerfile do box define AGENT_BOX_PORT");
  assert.equal(envOf("AGENT_BOX_URL"), `http://agent-box.braid.svc.cluster.local:${port}`);
  assert.match(box, /kind: Service\nmetadata:\n  name: agent-box\n  namespace: braid\n/);
  assert.match(box, new RegExp(`ports:\\n    - \\{port: ${port}, targetPort: ${port}\\}`));
});

test("o pod da API recebe o endereco do MCP do app, o mesmo do servico `mcp`", () => {
  assert.equal(envOf("BRAID_MCP_URL"), "http://mcp.braid.svc.cluster.local:3003/mcp");
  assert.equal(envOf("BRAID_MCP_URL"), envOf("MCP_URL"));
});

test("o box so aceita entrada do pod da API, na porta dele", () => {
  assert.match(box, /name: agent-box-from-api-only/);
  assert.match(box, /policyTypes: \[Ingress\]\n  ingress:\n    - from:\n        - podSelector:\n            matchLabels: \{app: api\}\n      ports:\n        - \{protocol: TCP, port: 3800\}/);
});

test("o segredo dos tokens por execucao e dos tres lados, e nenhuma chave de modelo vai ao box", () => {
  const loader = read("scripts/onepassword/loader.mjs");
  for (const scope of ["api-runtime", "mcp-runtime", "agent-box-runtime"]) {
    const block = loader.match(new RegExp(`"${scope}": \\{[\\s\\S]*?\\n  \\},`))?.[0] ?? "";
    assert.match(block, /AGENT_RUN_TOKEN_SECRET/, scope);
  }
  const boxScope = loader.match(/"agent-box-runtime": \{[\s\S]*?\n  \},/)?.[0] ?? "";
  assert.doesNotMatch(boxScope, /OPENROUTER|ANTHROPIC|OPENAI|EXA_API_KEY|FIRECRAWL/);
});
