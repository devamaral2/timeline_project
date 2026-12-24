// As etapas da bateria: tudo o que o repositorio sabe testar, sempre inteiro. Parte dos grupos do pipeline local
// (scripts/pipeline/plan.mjs), que ja tem a ordem e os comandos, e acrescenta o que ele deixa de fora por so testar a
// `main` depois do merge: os testes dos scripts, a validacao dos agentes, o mobile sempre e o desktop.

import { execFileSync } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gateGroups } from "../pipeline/plan.mjs";

const PIPELINE_DIR = join(dirname(fileURLToPath(import.meta.url)), "../pipeline");
const SLOT = join(dirname(fileURLToPath(import.meta.url)), "slot.sh");

/** @param {{ workers: number, desktop: boolean }} options `desktop`: ha CMake e Qt para compilar `apps/desktop`. */
export function batteryGroups({ workers, desktop }) {
  const [checks, ...rest] = gateGroups({ mobileTests: true }, { workers, scriptsDir: PIPELINE_DIR });
  return [
    [
      // `scripts` descobre sozinha os testes de script, inclusive os da etapa `ops` do pipeline.
      ...checks.filter((step) => step.name !== "ops"),
      { name: "scripts", command: "pnpm", args: ["run", "--silent", "scripts:test"] },
      { name: "agentes", command: "pnpm", args: ["run", "--silent", "agents:validate"] },
      ...(desktop ? [{ name: "desktop", command: "bash", args: [SLOT, "apps/desktop/bin/test"] }] : []),
    ],
    ...rest,
  ];
}

const onPath = (command, path = process.env.PATH ?? "") =>
  path.split(delimiter).some((dir) => {
    try {
      accessSync(join(dir, command), constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });

/** `apps/desktop` (C++ e Qt) so compila na maquina com Omarchy: aqui sem CMake ou sem Qt nao ha o que rodar. */
export const hasDesktopToolchain = (path) => onPath("cmake", path) && (onPath("qmake6", path) || onPath("qtpaths6", path));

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
