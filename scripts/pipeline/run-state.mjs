// O estado de uma execucao do pipeline, gravado a cada transicao ao lado dos logs das etapas
// (logs/<sha>/run.json). E a unica fonte de verdade do painel (viewer.mjs): o pipeline escreve, o painel le.
//
// Nunca derruba o pipeline: uma falha ao gravar o estado so deixa o painel desatualizado.

import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const RUN_FILE = "run.json";

const iso = (ms) => new Date(ms).toISOString();

/**
 * @param {{
 *   dir: string,
 *   sha: string,
 *   message?: string,
 *   pid?: number,
 *   now?: () => number,
 *   groups: { id: string, title: string, steps: { name: string, soft?: boolean }[] }[],
 *   onChange?: (state: object) => void,
 * }} input `dir` e a pasta de logs do commit. Uma etapa `soft` que falha vira aviso (APK, extensao): nao
 *   desfaz o deploy. Uma etapa derrubada porque outra do grupo falhou fica `stopped`, nao `failed`.
 *   `onChange` recebe o estado a cada gravacao (inclusive a primeira, do construtor): e o ponto em que o relator
 *   do deploy (report.mjs) se liga. Um gancho que quebra e ignorado, como uma falha ao gravar.
 */
export function createRunState({ dir, sha, message = "", pid = process.pid, now = Date.now, groups, onChange }) {
  const state = {
    version: 1,
    sha,
    message,
    pid,
    status: "running",
    startedAt: iso(now()),
    finishedAt: null,
    conclusion: null,
    groups: groups.map((group) => ({
      id: group.id,
      title: group.title,
      steps: group.steps.map((step) => ({
        name: step.name,
        status: "pending",
        soft: Boolean(step.soft),
        log: `${step.name}.log`,
        startedAt: null,
        finishedAt: null,
        note: null,
      })),
    })),
  };

  // Terminada a execucao, o estado nao muda mais: o filho que morre tarde (a execucao interrompida) nao reescreve etapa.
  const find = (name) => (state.status === "running" ? state.groups.flatMap((group) => group.steps).find((step) => step.name === name) : undefined);

  const save = () => {
    try {
      mkdirSync(dir, { recursive: true });
      const temp = join(dir, `${RUN_FILE}.tmp`);
      writeFileSync(temp, JSON.stringify(state));
      renameSync(temp, join(dir, RUN_FILE));
    } catch {}
    try {
      onChange?.(state);
    } catch {}
  };
  save();

  return {
    state,
    stepStarted(name) {
      const step = find(name);
      if (!step) return;
      step.status = "running";
      step.startedAt = iso(now());
      save();
    },
    stepFinished(name, { ok, aborted = false, note = null }) {
      const step = find(name);
      if (!step) return;
      step.status = ok ? "passed" : aborted ? "stopped" : step.soft ? "warning" : "failed";
      step.finishedAt = iso(now());
      step.note = note;
      save();
    },
    // Etapa que nao precisou rodar (o APK nao mudou): conta como passou, com a razao.
    stepSkipped(name, note) {
      const step = find(name);
      if (!step) return;
      step.status = "passed";
      step.startedAt = step.finishedAt = iso(now());
      step.note = note;
      save();
    },
    // `status`: "passed", "failed" ou "interrupted". Na falha e no fim normal, as etapas que nunca rodaram viram
    // "skipped". Interrompida, a que rodava fica "stopped" e as que nao rodaram seguem "pending" (na fila): o Braid as
    // mostra assim (ADR 0031), e foi a interrupcao, nao o pipeline, que decidiu que nao rodariam.
    finish(status, conclusion) {
      if (state.status !== "running") return;
      const at = iso(now());
      for (const group of state.groups) {
        for (const step of group.steps) {
          if (status === "interrupted") {
            if (step.status === "running") {
              step.status = "stopped";
              step.finishedAt = at;
            }
          } else if (step.status === "pending") step.status = "skipped";
        }
      }
      state.status = status;
      state.conclusion = conclusion;
      state.finishedAt = at;
      save();
    },
  };
}
