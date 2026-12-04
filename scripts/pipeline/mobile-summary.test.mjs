import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { format, summarize } from "./mobile-summary.mjs";

const suite = (name, { tests, failures = 0, skipped = 0, time = "0.5", body = "" }) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="${name}" tests="${tests}" skipped="${skipped}" failures="${failures}" errors="0" time="${time}">\n${body}</testsuite>\n`;

function withResults(files, run) {
  const dir = mkdtempSync(join(tmpdir(), "braid-mobile-resumo-"));
  mkdirSync(dir, { recursive: true });
  try {
    for (const [name, xml] of Object.entries(files)) writeFileSync(join(dir, name), xml);
    return run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("lista cada classe com a contagem e fecha com o total", () => {
  withResults(
    {
      "TEST-app.A.xml": suite("app.A", { tests: 3, time: "1.25" }),
      "TEST-app.B.xml": suite("app.B", { tests: 2, skipped: 1 }),
      "outro.txt": "ignorado",
    },
    (dir) => {
      const text = format(summarize(dir));
      assert.match(text, /✓ app\.A \(3 testes\) 1\.25s/);
      assert.match(text, /✓ app\.B \(2 testes\)/);
      assert.match(text, /Total: 5 testes em 2 classes, 0 falha\(s\), 1 ignorado\(s\)\./);
      assert.doesNotMatch(text, /reaproveitou/);
    },
  );
});

test("uma classe com falha aparece marcada, com o nome do teste que falhou", () => {
  withResults(
    {
      "TEST-app.C.xml": suite("app.C", {
        tests: 2,
        failures: 1,
        body: '<testcase name="passa" classname="app.C" time="0.1"/>\n<testcase name="quebra" classname="app.C" time="0.2">\n<failure message="x">trace</failure>\n</testcase>\n',
      }),
    },
    (dir) => {
      const text = format(summarize(dir));
      assert.match(text, /✗ app\.C \(2 testes, 1 falharam\)/);
      assert.match(text, /falhou: quebra/);
      assert.doesNotMatch(text, /falhou: passa/);
      assert.match(text, /1 falha\(s\)/);
    },
  );
});

test("quando o gradle reaproveitou o resultado, o resumo diz isso", () => {
  withResults({ "TEST-app.D.xml": suite("app.D", { tests: 1 }) }, (dir) => {
    assert.match(format(summarize(dir), { reused: true }), /reaproveitou o resultado da última execução/);
  });
});

test("sem pasta ou sem XML o resumo avisa em vez de quebrar", () => {
  assert.equal(format(summarize("/nao/existe")), "Testes do mobile: nenhum resultado encontrado.");
});

test("a linha de comando imprime o resumo mesmo quando o script está num caminho com espaço e #", () => {
  const root = mkdtempSync(join(tmpdir(), "braid-mobile-cli-"));
  try {
    const folder = join(root, "pasta com espaco #1");
    mkdirSync(join(folder, "xml"), { recursive: true });
    copyFileSync(fileURLToPath(new URL("./mobile-summary.mjs", import.meta.url)), join(folder, "mobile-summary.mjs"));
    writeFileSync(join(folder, "xml", "TEST-app.E.xml"), suite("app.E", { tests: 4 }));
    const out = execFileSync(process.execPath, [join(folder, "mobile-summary.mjs"), join(folder, "xml")], { encoding: "utf8" });
    assert.match(out, /✓ app\.E \(4 testes\)/);
    assert.match(out, /Total: 4 testes em 1 classes/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
