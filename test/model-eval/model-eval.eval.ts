/**
 * A AVALIACAO com o modelo de VERDADE (spec #432, ticket #456), fora da suite comum: so `vitest.eval.workspace.ts` a alcanca,
 * e so `pnpm eval:modelo` a roda (`run.mjs`). Sem o guarda de rede das suites: as partes com modelo fazem chamadas pagas.
 * Imprime o relatorio e o grava em `.data/model-eval/` (fora do git), com o JSON em `FREE_MODEL_EVAL_OUT` se houver. Uma meta
 * nao atingida (ou incompleta) reprova a parte, depois de o relatorio ter os numeros dela.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { runPart } from "./parts";
import { renderReport, type Section } from "./report";
import { planOf } from "./run.mjs";

const plan = planOf((process.env.EVAL_PARTS ?? "").split(",").filter(Boolean), process.env);
const sections: Section[] = [];

afterAll(() => {
  if (sections.length === 0) return;
  const report = renderReport(sections);
  const folder = resolve(fileURLToPath(new URL("../..", import.meta.url)), ".data/model-eval");
  mkdirSync(folder, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = resolve(folder, `${stamp}.md`);
  writeFileSync(file, report);
  if (process.env.FREE_MODEL_EVAL_OUT) writeFileSync(process.env.FREE_MODEL_EVAL_OUT, JSON.stringify(sections, null, 1));
  process.stdout.write(`\n${report}\nRelatorio gravado em ${file}\n`);
});

describe("avaliacao com o modelo de verdade", () => {
  it("o que rodar", () => {
    expect(plan.error).toBeUndefined();
  });

  it.each(plan.parts ?? [])("%s", async (part) => {
    const result = await runPart(part, {
      apiKey: process.env.FREE_MODEL_API_KEY?.trim(),
      model: process.env.FREE_MODEL?.trim() || undefined,
      detector: process.env.EVAL_DETECTOR,
    });
    sections.push(result);
    expect(result.goal?.status ?? "atingida").toBe("atingida");
  });
});
