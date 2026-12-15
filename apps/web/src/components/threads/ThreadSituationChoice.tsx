"use client";

import type { ThreadSituation } from "@repo/contracts";
import { Archive, Bookmark, ChevronDown } from "lucide-react";
import { type ComponentType, useRef, useState } from "react";
import { useDismiss } from "@/components/detail/detail-parts";
import { TaskChoiceList } from "@/components/task-detail/TaskChoice";
import { OpenMark } from "@/components/tasks/open-mark";
import detail from "@/components/task-detail/task-detail.module.css";
import { THREAD_CHOICES, THREAD_GROUP_TITLES, type ThreadChoice } from "@/lib/threads/thread-groups";
import styles from "./threads.module.css";

/** Aguardando revisao e o circulo com ponto, o mesmo glifo de Em aberto nas tarefas (spec "Deslizar com paradas"). */
const ICONS: Record<ThreadChoice, ComponentType<{ size?: number; strokeWidth?: number; "aria-hidden"?: boolean }>> = { awaiting_review: OpenMark, reserved: Bookmark, finished: Archive };

/**
 * A situacao da thread (ADR 0045) sob o titulo do detalhe: sem borda, o icone, o nome e o chevron, alinhados a margem do titulo.
 * O menu oferece Aguardando revisao, Reservadas e Finalizadas (a lista do status da tarefa, `TaskChoiceList`). Quem decide e a
 * thread, nao cada execucao. Escolher a que ja esta nao grava nada; `onChoose` recebe o que gravar.
 */
export function ThreadSituationChoice({ situation, disabled, onChoose }: {
  situation: ThreadSituation;
  disabled?: boolean;
  onChoose: (next: ThreadChoice) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(open, ref, () => setOpen(false));
  const Icon = ICONS[situation as ThreadChoice] ?? OpenMark;
  const name = THREAD_GROUP_TITLES[situation];
  return (
    <div className={styles.situationAnchor} ref={ref}>
      <button
        type="button"
        className={styles.situationTrigger}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Situação: ${name}. Trocar situação da thread`}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
      >
        <Icon size={18} strokeWidth={1.75} aria-hidden />
        {name}
        <ChevronDown aria-hidden />
      </button>
      {open ? (
        <TaskChoiceList<ThreadChoice>
          listLabel="Situação da thread"
          value={situation as ThreadChoice}
          className={detail.choiceList}
          options={THREAD_CHOICES.map(({ situation: value, label }) => {
            const Glyph = ICONS[value];
            return { value, label, icon: <Glyph size={18} strokeWidth={1.75} /> };
          })}
          onPick={(picked) => {
            setOpen(false);
            if (picked !== situation) onChoose(picked);
          }}
        />
      ) : null}
    </div>
  );
}
