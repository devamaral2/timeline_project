// As etapas da bateria: tudo o que o repositorio sabe testar, sempre inteiro. Parte dos grupos do pipeline local
// (scripts/pipeline/plan.mjs), que ja tem a ordem e os comandos, e acrescenta o que ele deixa de fora por so testar a
// `main` depois do merge: os testes dos scripts, a validacao dos agentes, o mobile sempre e o desktop.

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
  const [checks, ...rest] = gateGroups({ mobileTests: true }, { workers, scriptsDir: PIPELINE_DIR });
  return [
    [
      // `scripts` descobre sozinha os testes de script, inclusive os da etapa `ops` do pipeline.
      ...checks.filter((step) => step.name !== "ops"),
      { name: "scripts", command: "pnpm", args: ["run", "--silent", "scripts:test"] },
      { name: "agentes", command: "pnpm", args: ["run", "--silent", "agents:validate"] },
      ...(desktop ? [{ name: "desktop", command: "bash", args: [SLOT, "bash", DESKTOP] }] : []),
    ],
    ...rest,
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
