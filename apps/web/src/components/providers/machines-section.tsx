"use client";

import type { MachineCatalogModelDto, MachineDto } from "@repo/contracts";
import { Monitor } from "lucide-react";
import { OpenCandeia } from "@/components/machines/OpenCandeia";
import { machineRow } from "@/lib/machines/machines";
import { MACHINE_TEXTS as TEXTS } from "@/lib/machines/texts";
import styles from "./providers-screen.module.css";

/** O que a página sabe dos computadores: ainda lendo, não deu para ler, ou a lista (que pode ser vazia). */
export type MachinesState = { status: "loading" } | { status: "error" } | { status: "ready"; machines: readonly MachineDto[]; catalog: readonly MachineCatalogModelDto[] };

/**
 * "Computadores" (ticket #526): os computadores da pessoa, com se estão ligados e o que cada um tem de cada programa, e o botão
 * de remover (a confirmação é da página). Falhar aqui não derruba a página: só esta seção mostra o erro.
 */
export function MachinesSection({ state, now, removing, onRemove, onRetry, onCheck }: {
  state: MachinesState;
  now: Date;
  /** O computador cuja remoção está pendente: o botão dele fica marcado. */
  removing: string | null;
  onRemove: (machine: MachineDto) => void;
  onRetry: () => void;
  /** Relê os computadores e diz se já há um ligado (depois de "Abrir o Candeia"). */
  onCheck: () => Promise<boolean>;
}) {
  return (
    <section className={styles.section} aria-label={TEXTS.title}>
      <h2 className={styles.sectionTitle} tabIndex={-1} data-machines-title>{TEXTS.title}</h2>
      {state.status === "loading" ? <p className={styles.machinesNote} role="status">{TEXTS.loading}</p> : null}
      {state.status === "error" ? (
        <div className={styles.machinesNote}>
          <p className={styles.error} role="alert">{TEXTS.failed}</p>
          <button type="button" className={styles.outline} onClick={onRetry}>{TEXTS.retry}</button>
        </div>
      ) : null}
      {state.status === "ready" && state.machines.length === 0 ? <p className={styles.machinesNote}>{TEXTS.empty}</p> : null}
      {state.status === "ready" && state.machines.length > 0 ? (
        <ul className={styles.list} aria-label={TEXTS.listLabel}>
          {state.machines.map((machine) => {
            const row = machineRow(machine, now);
            return (
              <li key={machine.id} className={styles.machine} data-machine={machine.id}>
                <span className={styles.plateSolid}><Monitor aria-hidden /></span>
                <span className={styles.serviceTexts}>
                  <span className={styles.name}>{row.name}</span>
                  <span className={styles.machineStatus} data-online={row.online || undefined}>
                    <span className={styles.machineDot} aria-hidden />
                    {row.status}
                  </span>
                  <span className={styles.badges}>{`${row.os}, ${row.appVersion}`}</span>
                  {row.programs.length > 0 ? (
                    <ul className={styles.machinePrograms} aria-label={`Programas de ${row.name}`}>
                      {row.programs.map((program) => <li key={program}>{program}</li>)}
                    </ul>
                  ) : null}
                </span>
                <button
                  type="button"
                  className={styles.ghost}
                  data-remove-machine={machine.id}
                  aria-label={TEXTS.removeLabel(row.name)}
                  aria-disabled={removing === machine.id || undefined}
                  onClick={() => onRemove(machine)}
                >
                  {TEXTS.remove}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {state.status === "ready" && !state.machines.some((machine) => machine.online) ? (
        <div className={styles.machinesNote}><OpenCandeia check={onCheck} className={styles.outline} noteClassName={styles.openNote} /></div>
      ) : null}
    </section>
  );
}
