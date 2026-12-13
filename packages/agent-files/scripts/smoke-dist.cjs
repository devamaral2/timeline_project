#!/usr/bin/env node
/**
 * Teste de fumaca do pacote construido: o vitest resolve do fonte e esconde o que so quebra no `node` de verdade (o
 * repositorio e CommonJS). Carrega `@repo/agent-files` pelo mapa `exports`, abre uma pasta temporaria, edita um arquivo
 * de skill e confere o backup e a recusa de um caminho fora da pasta, tudo pelo `dist`.
 */
const assert = require("node:assert/strict");
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");

const files = require("@repo/agent-files");

for (const name of ["AgentFilesService", "AgentFileNotFoundError", "AgentFileInputError", "parseFrontmatterTags"]) {
  assert.ok(files[name], `${name} is exported`);
}

(async () => {
  const dir = mkdtempSync(join(tmpdir(), "agent-files-smoke-"));
  try {
    const path = "hermes/skills/cafe/SKILL.md";
    mkdirSync(join(dir, "hermes/skills/cafe"), { recursive: true });
    writeFileSync(join(dir, path), "# v1");
    const service = new files.AgentFilesService(dir, { pollMs: 0 });
    await service.start();
    await service.write(path, "# v2");
    assert.equal(readFileSync(join(dir, path), "utf8"), "# v2");
    assert.equal((await service.listBackups(path)).length, 1);
    assert.throws(() => service.read("../etc/passwd"), files.AgentFileNotFoundError);
    service.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log("agent-files smoke: ok");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
