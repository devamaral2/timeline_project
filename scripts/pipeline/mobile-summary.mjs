// Resumo dos testes do Android para o log do pipeline: le os XML que o gradle deixa em
// <pasta>/*.xml (um por classe) e lista cada classe com o que rodou. O gradle sozinho imprime
// "testDebugUnitTest UP-TO-DATE" quando nada mudou, e o log ficava sem nenhum teste a vista.
//
// Uso: node mobile-summary.mjs <pasta-dos-xml> [--reaproveitado]
// Sai com 0 mesmo se a pasta nao existir: quem decide passou/falhou e o gradle, nao este resumo.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const attr = (tag, name) => Number(tag.match(new RegExp(`\\b${name}="(\\d+)"`))?.[1] ?? 0);

/** @param {string} dir pasta com os TEST-*.xml */
export function summarize(dir) {
  let names = [];
  try {
    names = readdirSync(dir).filter((name) => /^TEST-.*\.xml$/.test(name));
  } catch {}
  const classes = [];
  for (const name of names.sort()) {
    const xml = readFileSync(join(dir, name), "utf8");
    const suite = xml.match(/<testsuite\b[^>]*>/)?.[0];
    if (!suite) continue;
    const failed = [...xml.matchAll(/<testcase\b[^>]*\bname="([^"]*)"[^>]*>\s*<(?:failure|error)\b/g)].map((match) => match[1]);
    classes.push({
      name: suite.match(/\bname="([^"]*)"/)?.[1] ?? name,
      tests: attr(suite, "tests"),
      skipped: attr(suite, "skipped"),
      failures: attr(suite, "failures") + attr(suite, "errors"),
      seconds: Number(suite.match(/\btime="([\d.]+)"/)?.[1] ?? 0),
      failed,
    });
  }
  return classes;
}

export function format(classes, { reused = false } = {}) {
  if (!classes.length) return "Testes do mobile: nenhum resultado encontrado.";
  const total = classes.reduce((sum, item) => sum + item.tests, 0);
  const failures = classes.reduce((sum, item) => sum + item.failures, 0);
  const skipped = classes.reduce((sum, item) => sum + item.skipped, 0);
  const lines = ["", "Testes do mobile (por classe):"];
  for (const item of classes) {
    const mark = item.failures ? "✗" : "✓";
    lines.push(` ${mark} ${item.name} (${item.tests} testes${item.failures ? `, ${item.failures} falharam` : ""}) ${item.seconds.toFixed(2)}s`);
    for (const name of item.failed) lines.push(`     falhou: ${name}`);
  }
  lines.push(`Total: ${total} testes em ${classes.length} classes, ${failures} falha(s), ${skipped} ignorado(s).`);
  if (reused) lines.push("O gradle reaproveitou o resultado da última execução (nenhum arquivo do mobile mudou desde então); acima está o que ela registrou.");
  return lines.join("\n");
}

// pathToFileURL codifica espaco e "#" como o import.meta.url; comparar com `file://` + caminho cru falharia nesses caminhos.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [dir, flag] = process.argv.slice(2);
  console.log(format(summarize(dir), { reused: flag === "--reaproveitado" }));
}
