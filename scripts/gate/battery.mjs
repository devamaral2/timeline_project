// As etapas da bateria: tudo o que o repositorio sabe testar, sempre inteiro. Parte dos grupos do pipeline local
// (scripts/pipeline/plan.mjs), que ja tem a ordem e os comandos, e acrescenta o que ele deixa de fora por so testar a
// `main` depois do merge: os testes dos scripts, a validacao dos agentes, o mobile sempre e o desktop.
//
// O pipeline roda sozinho e em serie; aqui os grupos sao quatro. O `build` fica sozinho porque grava os `dist/`: o typecheck,
// antes dele, grava os mesmos, e o e2e, depois, sobe a aplicacao a partir deles. Os dois costumam sair do cache em segundos,
// entao as suites vao todas para o ultimo grupo, sem uma esperar o fim da outra: quem limita quantas rodam ao mesmo tempo e a
// fila (slot.sh). Dentro do grupo a ordem e a de chegada a fila: primeiro os unitarios, os mais longos, e o e2e, que pede duas
// vagas. Neste grupo ninguem regrava os `dist/`: sem o `BRAID_DIST_READY`, a integracao recompilaria a API com o e2e a subi-la.

import { execFileSync, spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gateGroups } from "../pipeline/plan.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const PIPELINE_DIR = join(HERE, "../pipeline");
const SLOT = join(HERE, "slot.sh");
const DESKTOP = join(HERE, "desktop.sh");

/** A suite que le os `dist/` usa os que a etapa `build` acabou de gravar, em vez de compilar de novo. */
const onReadyDist = (step) => ({ ...step, env: { ...step.env, BRAID_DIST_READY: "1" } });

/**
 * Pede a vaga antes do comando. Os scripts do package.json tambem a pedem, mas so depois de o pnpm subir: quem chama o `slot.sh`
 * direto passaria na frente, e a ordem do grupo nao valeria. Dentro da vaga, o pedido do script nao espera de novo.
 */
const queued = (step, ...need) => ({ ...step, command: "bash", args: [SLOT, ...need, step.command, ...step.args] });

// O e2e roda sobre o web compilado, que nao emite os avisos do React (`key` repetida, elemento aninhado errado). A varredura de
// paginas falha com qualquer `console.error`: aqui ela abre cada tela tambem no `next dev`, onde eles aparecem.
const PAGES_IN_DEV = {
  name: "e2e-dev",
  command: "pnpm",
  args: ["exec", "playwright", "test", "--config", "test/e2e/playwright.config.ts", "--project=desktop", "pages-sweep.e2e"],
  env: { BRAID_E2E_WEB: "dev", BRAID_E2E_WORKERS: "1" },
};

/** @param {{ workers: number, desktop: boolean }} options `desktop`: ha como compilar `apps/desktop` aqui (`canTestDesktop`). */
export function batteryGroups({ workers, desktop }) {
  const step = Object.fromEntries(
    gateGroups({ mobileTests: true }, { workers, scriptsDir: PIPELINE_DIR })
      .flat()
      .map((each) => [each.name, each]),
  );
  return [
    [
      step.biome,
      step.typecheck,
      { name: "agentes", command: "pnpm", args: ["run", "--silent", "agents:validate"] },
    ],
    [step.build],
    // O `mobile` tambem gera as fixtures; aqui, a desatualizada aparece em segundos, e nao depois de todas as suites. Depois do
    // build, porque o gerador le os `dist/`.
    [{ name: "fixtures", command: "pnpm", args: ["--filter", "@repo/mobile", "run", "fixtures"] }],
    [
      queued(step.unit),
      queued(onReadyDist(step.e2e), "--slots", "2", "--memory", "6144"),
      queued(onReadyDist(step.integration)),
      queued(onReadyDist(PAGES_IN_DEV)),
      ...(desktop ? [queued({ name: "desktop", command: "bash", args: [DESKTOP] }, "--memory", "6144")] : []),
      // Uma vaga so para o lint e os testes: cada um pediria a sua, e o segundo voltaria para o fim da fila.
      queued(step.mobile),
      // Descobre sozinha os testes de script, inclusive os da etapa `ops` do pipeline. Nao passa pela fila.
      { name: "scripts", command: "pnpm", args: ["run", "--silent", "scripts:test"] },
    ],
  ];
}

/** Ha como compilar e testar `apps/desktop` (C++ e Qt) aqui: com CMake e Qt 6 na maquina ou, sem eles, num container. */
export const canTestDesktop = (env = process.env) => spawnSync("/bin/bash", [DESKTOP, "--how"], { env, stdio: "ignore" }).status === 0;

/** A branch mexe em `apps/desktop`? Sem `origin/main` para comparar, responde que sim. */
export function touchesDesktop(root) {
  const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  try {
    const base = git("merge-base", "origin/main", "HEAD");
    return Boolean(git("diff", "--name-only", base, "--", "apps/desktop") || git("status", "--short", "--", "apps/desktop"));
  } catch {
    return true;
  }
}
