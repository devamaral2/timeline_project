import { defineConfig } from "vitest/config";
import { shared } from "./vitest.shared.mts";

/**
 * A avaliacao com o modelo de verdade (#456), rodada a pedido por `pnpm eval:modelo`. Nenhum outro comando usa este arquivo:
 * ela faz chamadas pagas e por isso nao leva o guarda de rede das suites.
 */
export default defineConfig({
  ...shared,
  test: {
    ...shared.test,
    projects: [
      {
        test: {
          name: "eval-modelo",
          root: "./test/model-eval",
          environment: "node",
          include: ["**/*.eval.ts"],
          hookTimeout: 120_000,
          testTimeout: 3_600_000,
          fileParallelism: false,
        },
      },
    ],
  },
});
