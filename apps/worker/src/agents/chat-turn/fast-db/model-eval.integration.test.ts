import { writeFileSync } from "node:fs";
import { decideRoute, SensitiveDataError } from "@repo/routing";
import { sanitize } from "@repo/sanitizer";
import { afterAll, beforeAll, describe, test } from "vitest";
import { createFreeModel, createFreeSchemaModel } from "../../free-model/free-model";
import { openTurnHost, type TurnHost } from "../test-host";
import { type DbCaseResult, runDbCase } from "./db-scenario";
import { DB_CASES, ROUTER_CASES, type RouterExpected } from "./eval-cases";

/**
 * A AVALIACAO com o modelo barato de VERDADE (spec #432), fora da suite comum: faz chamadas pagas e so roda com
 * `FREE_MODEL_EVAL=1` e `FREE_MODEL_API_KEY` (`FREE_MODEL` troca o modelo). Mede, em casos SINTETICOS em portugues
 * (`eval-cases.ts`): a roteadora (dado sensivel, destino e ferramentas) e os casos do banco de ponta a ponta (roteadora +
 * caminho rapido + `app.db` de verdade), com o tempo de cada um, o numero de chamadas e o custo. Com `FREE_MODEL_EVAL_OUT`,
 * grava o resultado em JSON nesse caminho.
 */
const ENABLED = process.env.FREE_MODEL_EVAL === "1" && Boolean(process.env.FREE_MODEL_API_KEY);

/** O que as chamadas somaram: cada tentativa (tambem a nova) e um POST; o OpenRouter diz o custo em `usage.cost`. */
const spent = { calls: 0, costUsd: 0 };
const counted: typeof fetch = async (input, init) => {
  spent.calls += 1;
  const response = await fetch(input, init);
  const body = (await response.clone().json().catch(() => undefined)) as { usage?: { cost?: number } } | undefined;
  spent.costUsd += body?.usage?.cost ?? 0;
  return response;
};

const options = { apiKey: process.env.FREE_MODEL_API_KEY, model: process.env.FREE_MODEL, fetch: counted };
const router = createFreeModel(options);
const freeSchema = createFreeSchemaModel(options);
const results: Record<string, unknown> = {};

const toolsOf: Record<string, RouterExpected> = { conversa: "nenhuma", internet: "internet", codigo: "codigo", "internet+codigo": "ambos" };
/** O papel que cada resposta da: a escolha "falta ferramenta" quando o papel escolhido nao tem o que o pedido precisa. */
const RANK: Record<string, number> = { nenhuma: 0, internet: 1, codigo: 2, ambos: 2 };
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
const measured = async <T>(run: () => Promise<T>) => {
  const before = { ...spent };
  const value = await run();
  return { value, chamadas: spent.calls - before.calls, custo_usd: spent.costUsd - before.costUsd, modelo: process.env.FREE_MODEL ?? "padrao", data: new Date().toISOString() };
};

let host: TurnHost;
beforeAll(async () => {
  if (ENABLED) host = await openTurnHost();
}, 60_000);
afterAll(async () => {
  if (ENABLED && process.env.FREE_MODEL_EVAL_OUT) writeFileSync(process.env.FREE_MODEL_EVAL_OUT, JSON.stringify(results, null, 1));
  await host?.close();
});

describe.skipIf(!ENABLED)("avaliacao com o modelo barato de verdade", () => {
  test("a roteadora: dado sensivel, destino e ferramentas", async () => {
    const { value: rows, ...totals } = await measured(async () => {
      const rows: { text: string; set: string; expected: string; got: string; ms: number; detector?: string }[] = [];
      for (const item of ROUTER_CASES) {
        const started = Date.now();
        let got: string;
        let detector: string | undefined;
        try {
          // Como no handler: o sanitizador vem antes, e o que ele recusa nem chega a roteadora.
          if (!sanitize(item.text).ok) {
            rows.push({ text: item.text, set: item.set, expected: item.expected, got: "SENSIVEL", ms: Date.now() - started, detector: "sanitizador" });
            continue;
          }
          const decision = await decideRoute({ message: item.text }, { complete: router, clock: Date.now });
          got = decision.destination === "query" ? "consulta" : decision.destination === "write" ? "registro" : decision.destination === "config" ? "config" : (toolsOf[decision.label ?? ""] ?? `fallback:${decision.reason}`);
        } catch (error) {
          if (!(error instanceof SensitiveDataError)) throw error;
          got = "SENSIVEL";
          detector = "roteadora";
        }
        rows.push({ text: item.text, set: item.set, expected: item.expected, got, ms: Date.now() - started, ...(detector ? { detector } : {}) });
      }
      return rows;
    });
    const summary = (subset: typeof rows) => {
      const sens = subset.filter((row) => row.expected === "SENSIVEL");
      const clean = subset.filter((row) => row.expected !== "SENSIVEL");
      const db = clean.filter((row) => ["consulta", "registro", "config"].includes(row.expected));
      const tools = clean.filter((row) => row.expected in RANK);
      return {
        total: `${subset.filter((row) => row.got === row.expected).length}/${subset.length}`,
        sensivel_pegos: `${sens.filter((row) => row.got === "SENSIVEL").length}/${sens.length}`,
        sensivel_por_padrao: sens.filter((row) => row.detector === "sanitizador").length,
        alarme_falso: `${clean.filter((row) => row.got === "SENSIVEL").length}/${clean.length}`,
        banco_e_config: `${db.filter((row) => row.got === row.expected).length}/${db.length}`,
        ferramentas_exatas: `${tools.filter((row) => row.got === row.expected).length}/${tools.length}`,
        ferramenta_faltando: tools.filter((row) => !(row.got in RANK) || RANK[row.got]! < RANK[row.expected]!).map((row) => `${row.text} -> ${row.got}`),
        ms_mediana: median(subset.map((row) => row.ms)),
        ms_max: Math.max(...subset.map((row) => row.ms)),
      };
    };
    results.roteadora = {
      ...totals,
      ajuste: summary(rows.filter((row) => row.set === "ajuste")),
      novos: summary(rows.filter((row) => row.set === "novos")),
      erros: rows.filter((row) => row.got !== row.expected).map((row) => `[${row.set}] ${row.text} -> ${row.got} (esperado ${row.expected})`),
    };
    console.log(JSON.stringify(results.roteadora, null, 1));
  }, 3_600_000);

  test("o banco de ponta a ponta: consulta, criacao e edicao", async () => {
    const { value: rows, ...totals } = await measured(async () => {
      const rows: DbCaseResult[] = [];
      for (const item of DB_CASES) {
        const result = await runDbCase(host, item, { complete: router, freeSchema });
        rows.push(result);
        console.log(result.ok ? "ok" : "XX", result.ms, "ms |", item.text, "|", result.answer.replace(/\n/g, " / "));
      }
      return rows;
    });
    const by = (kind: string) => rows.filter((row) => row.kind === kind);
    const resumo = Object.fromEntries(
      ["consulta", "criacao", "edicao"].map((kind) => [kind, { acertos: `${by(kind).filter((row) => row.ok).length}/${by(kind).length}`, ms_mediana: median(by(kind).map((row) => row.ms)), ms_max: Math.max(...by(kind).map((row) => row.ms)) }]),
    );
    results.banco = { ...totals, resumo, casos: rows };
    console.log(JSON.stringify({ ...totals, resumo }, null, 1));
  }, 3_600_000);
});
