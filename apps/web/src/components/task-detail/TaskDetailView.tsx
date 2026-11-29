"use client";

import { Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import type { ArtifactDto, TaskDto, TaskPriority, HumanTaskStatus } from "@repo/contracts";
import { agendaRefreshEvent } from "@/components/agenda/agenda-refresh";
import { BackLink, DetailFrame, DetailMenu, DetailMessage, MenuItem, detailIcon } from "@/components/detail/detail-parts";
import { EntityAiEditBar } from "@/components/detail/EntityAiEditBar";
import { RecordSection } from "@/components/detail/record-section";
import { DeleteTaskDialog } from "@/components/tasks/DeleteTaskDialog";
import { useMotionRouter } from "@/components/shell/navigation-motion";
import { ApiRequestError } from "@/lib/api/client-request";
import { type EditTaskInput, updateTask } from "@/lib/api/tasks";
import { priorityPatch, statusPatch } from "@/lib/tasks/task-read-model";
import { useReadOnly } from "@/lib/session/read-only-store";
import { TaskArtifactsSection } from "./TaskArtifactsSection";
import { addDraftArtifact, addFoodCopy, artifactLinkInputs, draftArtifactsFromTask } from "./task-artifact-draft";
import { TaskDetailHeader } from "./TaskDetailHeader";
import { TaskInfoSection } from "./TaskInfoSection";
import { TaskRequestsSection } from "./TaskRequestsSection";
import { TaskHierarchySection } from "./TaskHierarchySection";
import styles from "./task-detail.module.css";

interface TaskDetailViewProps {
  userId: string;
  task: TaskDto;
  /** Relê a tarefa depois de uma troca. Não lança: a falha fica com a tela que o carregou. */
  onChanged: () => Promise<void>;
  /** O aviso de um puxão na tela que falhou. Fica no topo do conteúdo, onde a pessoa puxou. */
  notice?: string | null;
}

const STALE_MESSAGE = "Esta tarefa mudou em outro lugar. Carregamos a versão atual; confira e tente de novo.";

/**
 * O detalhe de tarefa em modo de leitura, a rota única para agenda e lista de
 * tarefas. A tela é uma coluna de seções separadas: o topo (este arquivo e
 * `TaskDetailHeader`), as Informações (`TaskInfoSection`), e as seções de
 * relação: Tarefa principal e Subtarefas (`TaskHierarchySection`), Artefatos (`TaskArtifactsSection`) e Pedidos (`TaskRequestsSection`: criado e atualizado por); por último, o Registro (`RecordSection`). "Excluir" fica no menu "Mais ações" do
 * topo, ao lado de "Editar" (ticket 23). Artefatos aparece sempre, com a ação de ligar um artefato embaixo, que
 * grava na hora, sem passar pela edição. A hierarquia só se lê aqui: subtarefa se liga na edição ou pelo agente.
 */
export function TaskDetailView({ userId, task, onChanged, notice }: TaskDetailViewProps) {
  const router = useMotionRouter();
  const readOnly = useReadOnly();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const editHref = `/${userId}/tarefas/${task.id}/editar`;

  /** Manda a troca com a revisão lida. Revisão velha: relê a tarefa e avisa, sem gravar nada. */
  async function change(patch: EditTaskInput, failure: string) {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      await updateTask(task.id, patch);
      window.dispatchEvent(new Event(agendaRefreshEvent));
      await onChanged();
    } catch (cause) {
      if (cause instanceof ApiRequestError && cause.kind === "stale_revision") {
        await onChanged();
        setError(STALE_MESSAGE);
      } else {
        setError(failure);
      }
    } finally {
      setSaving(false);
    }
  }

  const changeStatus = (status: HumanTaskStatus) =>
    change(statusPatch(task, status, new Date()), "Não foi possível trocar o status. Tente novamente.");
  const changePriority = (priority: TaskPriority) =>
    change(priorityPatch(task, priority), "Não foi possível trocar a prioridade. Tente novamente.");

  /** Artefato ligado no detalhe: no fim da lista; na refeição, o alimento entra como cópia nova, sem quantidade. */
  const addArtifact = (artifact: ArtifactDto) => {
    const current = draftArtifactsFromTask(task.artifacts);
    const next = task.kind === "meal" ? addFoodCopy(current, artifact, crypto.randomUUID()) : addDraftArtifact(current, artifact);
    return change({ expectedRevision: task.revision, artifacts: artifactLinkInputs(next) }, "Não foi possível ligar o artefato. Tente novamente.");
  };

  /** O pedido de transcrição já gravou o artefato do vídeo na Leitura diária: relê a tarefa e a agenda. */
  const videoRequested = () => {
    window.dispatchEvent(new Event(agendaRefreshEvent));
    void onChanged();
  };

  const lead = (
    <>
      <nav className={styles.topbar} aria-label="Navegação do registro">
        <BackLink href={`/${userId}`} label="Voltar para a Agenda" />
        <span className={styles.topbarTitle}>Tarefa</span>
        <div className={styles.topbarActions}>
          {readOnly ? null : <DetailMenu label="Mais ações">
            {(close) => (
              <>
                <MenuItem icon={<Pencil {...detailIcon} />} onClick={() => { close(); router.push(editHref); }}>Editar</MenuItem>
                <MenuItem icon={<Trash2 {...detailIcon} />} danger onClick={() => { close(); setConfirmingDelete(true); }}>Excluir</MenuItem>
              </>
            )}
          </DetailMenu>}
        </div>
      </nav>
      <TaskDetailHeader task={task} busy={saving} onStatusChange={changeStatus} onPriorityChange={changePriority} />
    </>
  );

  return (
    <DetailFrame type={task.kind} leadLabel="Resumo da tarefa" bodyLabel="Conteúdo da tarefa" lead={lead}>
      {notice ? <DetailMessage alert>{notice}</DetailMessage> : null}
      <TaskInfoSection userId={userId} task={task} />
      <TaskHierarchySection userId={userId} task={task} />
      <TaskArtifactsSection
        userId={userId}
        task={task}
        busy={saving}
        onAddArtifact={readOnly ? undefined : (artifact) => void addArtifact(artifact)}
        onVideoRequested={readOnly ? undefined : videoRequested}
      />
      <TaskRequestsSection userId={userId} task={task} />
      <RecordSection createdAt={task.createdAt} updatedAt={task.updatedAt} />
      {error ? <DetailMessage alert>{error}</DetailMessage> : null}
      {readOnly ? null : (
        <EntityAiEditBar
          userId={userId}
          entityType="task"
          entityId={task.id}
          onEdited={() => {
            window.dispatchEvent(new Event(agendaRefreshEvent));
            void onChanged();
          }}
        />
      )}
      {confirmingDelete ? (
        <DeleteTaskDialog
          taskId={task.id}
          taskName={task.name}
          onClose={() => setConfirmingDelete(false)}
          onDeleted={() => {
            window.dispatchEvent(new Event(agendaRefreshEvent));
            router.back();
          }}
        />
      ) : null}
    </DetailFrame>
  );
}
