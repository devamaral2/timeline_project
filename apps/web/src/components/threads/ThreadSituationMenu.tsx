"use client";

import type { SetThreadSituationInput, ThreadDto } from "@repo/contracts";
import { CircleCheck, CircleDashed, Clock, Eye, type LucideIcon } from "lucide-react";
import { useRef, useState } from "react";
import { useDismiss } from "@/components/detail/detail-parts";
import { TaskChoiceList } from "@/components/task-detail/TaskChoice";
import detail from "@/components/task-detail/task-detail.module.css";
import { type SituationChoice, situationChoiceOf, situationFromChoice, threadSituationChoices, threadTitle } from "@/lib/threads/thread-groups";
import styles from "./threads.module.css";

const ICONS: Record<SituationChoice, LucideIcon> = { awaiting_review: Eye, reserved: Clock, finished: CircleCheck, none: CircleDashed };

function iconOf(choice: SituationChoice) {
  const Icon = ICONS[choice];
  return <Icon width={16} height={16} />;
}

/**
 * O icone da situacao da linha (ADR 0045): mostra a situacao que a thread tem e abre a escolha (Aguardar revisao, Reservar,
 * Finalizar, Sem marcacao), a mesma lista do status da tarefa (`TaskChoiceList`). Escolher o valor que ja esta nao grava nada.
 * Quem grava (de forma otimista) e a tela: aqui so se avisa o que foi escolhido.
 */
export function ThreadSituationMenu({ thread, onChoose }: { thread: ThreadDto; onChoose: (next: SetThreadSituationInput["situation"]) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(open, ref, () => setOpen(false));
  const value = situationChoiceOf(thread.situation);
  const options = threadSituationChoices(thread.kind);
  const current = options.find((option) => option.value === value)?.current ?? "";
  const Icon = ICONS[value];
  return (
    <div className={`${detail.choice} ${styles.situation}`} ref={ref}>
      <button
        type="button"
        className={styles.situationButton}
        data-situation={value}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Situação de “${threadTitle(thread)}”: ${current}`}
        onClick={() => setOpen((now) => !now)}
      >
        <Icon aria-hidden />
      </button>
      {open ? (
        <TaskChoiceList<SituationChoice>
          listLabel="Situação da thread"
          value={value}
          className={detail.choiceList}
          options={options.map((option) => ({ value: option.value, label: option.label, icon: iconOf(option.value) }))}
          onPick={(picked) => {
            setOpen(false);
            if (picked !== value) onChoose(situationFromChoice(picked));
          }}
        />
      ) : null}
    </div>
  );
}
