// O rastro (trace) do Playwright de uma falha no e2e do pipeline. O Playwright grava `trace.zip` por teste que
// falha (`trace: "retain-on-failure"`) dentro do `outputDir` (test/e2e/playwright.config.ts le BRAID_E2E_OUTPUT_DIR).
// O pipeline aponta esse diretorio para dentro da pasta de logs do commit: estavel, fora do git e fora do clone de
// trabalho, que a execucao seguinte reescreve. A mensagem vai para o log da etapa, que o painel mostra sem terminal.

import { readdirSync } from "node:fs";
import { join, relative } from "node:path";

export const E2E_OUTPUT_ENV = "BRAID_E2E_OUTPUT_DIR";

// Pasta do rastro de uma execucao: ao lado dos .log do commit.
export const e2eOutputDir = (logDir, step = "e2e") => join(logDir, `${step}-results`);

/** Todos os `trace.zip` embaixo de `dir`, em ordem; vazio se a pasta nao existe. */
export function findTraces(dir) {
  const found = [];
  const walk = (current) => {
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name === "trace.zip") found.push(path);
    }
  };
  walk(dir);
  return found;
}

/** O texto que o log da etapa e2e ganha quando ela falha. */
export function traceHint(dir) {
  const traces = findTraces(dir);
  if (!traces.length) {
    return `\nRastro do Playwright: nenhum trace.zip em ${dir} (a falha veio antes de algum teste rodar, ou de um teste que nao grava rastro).\n`;
  }
  const lines = traces.map((trace) => `  ${relative(dir, trace)}`);
  return [
    "",
    `Rastro do Playwright (${traces.length} teste(s) com falha), em ${dir}:`,
    ...lines,
    "Para abrir (precisa de ambiente grafico):",
    `  pnpm exec playwright show-trace ${traces[0]}`,
    "Sem ambiente grafico, suba o arquivo em https://trace.playwright.dev (ele abre no navegador, sem enviar nada).",
    "",
  ].join("\n");
}

/**
 * A etapa do Playwright (`e2e` e, na bateria, `e2e-dev`) com o que o pipeline acrescenta: o diretorio do rastro (env) e a mensagem de falha.
 * As demais etapas passam como estao.
 */
export function withE2eTrace(step, logDir) {
  if (!/^e2e(-|$)/.test(step.name)) return step;
  const dir = e2eOutputDir(logDir, step.name);
  return { ...step, env: { ...step.env, [E2E_OUTPUT_ENV]: dir }, afterFailure: () => traceHint(dir) };
}
