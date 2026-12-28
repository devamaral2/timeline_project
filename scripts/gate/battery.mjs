// As etapas da bateria: tudo o que o repositorio sabe testar, sempre inteiro. Parte dos grupos do pipeline local
// (scripts/pipeline/plan.mjs), que ja tem a ordem e os comandos, e acrescenta o que ele deixa de fora por so testar a
// `main` depois do merge: os testes dos scripts, a validacao dos agentes, o mobile sempre e o desktop.
//
// O pipeline roda sozinho e em serie; aqui os grupos sao tres, cada um com tudo o que pode andar junto, e quem limita quantas
// etapas rodam ao mesmo tempo e a fila (slot.sh). O `build` fica sozinho porque grava os `dist/`: o typecheck, antes dele,
// grava os mesmos, e o e2e, depois, sobe a aplicacao a partir deles. Os testes unitarios e de integracao leem o fonte.

import { execFileSync, spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gateGroups } from "../pipeline/plan.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const PIPELINE_DIR = join(HERE, "../pipeline");
const SLOT = join(HERE, "slot.sh");
const DESKTOP = join(HERE, "desktop.sh");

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
      // Descobre sozinha os testes de script, inclusive os da etapa `ops` do pipeline.
      { name: "scripts", command: "pnpm", args: ["run", "--silent", "scripts:test"] },
      { name: "agentes", command: "pnpm", args: ["run", "--silent", "agents:validate"] },
      // Uma vaga so para o lint e os testes: cada um pediria a sua, e o segundo voltaria para o fim da fila.
      { ...step.mobile, args: [SLOT, step.mobile.command, ...step.mobile.args] },
      ...(desktop ? [{ name: "desktop", command: "bash", args: [SLOT, "--memory", "6144", "bash", DESKTOP] }] : []),
      step.unit,
    ],
    [step.build],
    [step.integration, step.e2e],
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
