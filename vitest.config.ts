import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";

/**
 * Config raiz. Os projetos (web, api, entities, persistence) vivem em
 * `vitest.workspace.ts`; aqui ficam so as opcoes globais da execucao.
 *
 * O padrao do vitest e um worker por nucleo: 3,8 GB e a maquina inteira para uma suite so. Com quatro, a mesma suite usa
 * metade da memoria e um terco menos de CPU, e varios agentes testam ao mesmo tempo. `--maxWorkers` na linha de comando vence.
 */
export default defineConfig({
  test: {
    maxWorkers: Math.max(1, Math.min(4, availableParallelism() - 1)),
    minWorkers: 1,
  },
});
