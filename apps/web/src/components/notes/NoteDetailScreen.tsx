"use client";

import type { ArtifactDto, ArtifactTaskLinkDto } from "@repo/contracts";
import { isFreeTextArtifact } from "@repo/contracts/artifact-types";
import { Pencil, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  BackLink, DetailFact, DetailFacts, DetailFrame, DetailHeading, DetailMenu, DetailMessage, DetailNav, DetailSection, LinkList, LinkRow, MenuItem, TagPills, detailIcon,
} from "@/components/detail/detail-parts";
import { ProjectDetailLink } from "@/components/projects/ProjectDetailLink";
import { EntityAiEditBar } from "@/components/detail/EntityAiEditBar";
import { ModelFacts } from "@/components/detail/model-facts";
import { RecordSection } from "@/components/detail/record-section";
import { TaskKindMark } from "@/components/tasks/task-kind-mark";
import { useMotionRouter } from "@/components/shell/navigation-motion";
import { getArtifact } from "@/lib/api/artifacts";
import { ApiRequestError } from "@/lib/api/client-request";
import { artifactCopy, dropArtifactCopy, keepArtifactCopy } from "@/lib/artifacts/artifact-copies";
import { artifactTypeName } from "@/lib/artifacts/artifact-model";
import { editEntityTypeOfArtifact } from "@/lib/entity-edit/entity-edit-target";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { useNow } from "@/lib/tasks/use-now";
import { pendingMealEditMessage } from "@/lib/notes/meal-generation";
import { whenLabel } from "@/lib/notes/notes-model";
import { usePendingMealRefresh } from "@/lib/notes/use-pending-meal-refresh";
import { ArtifactContent } from "./ArtifactContent";
import { ArtifactTypeCapsule } from "./ArtifactTypeCapsule";
import styles from "./artifact-detail.module.css";
import { DeleteNoteDialog } from "./DeleteNoteDialog";

type LoadState = "loading" | "ready" | "missing" | "error";

const REFRESH_FAILURE_MESSAGE = "Não foi possível atualizar o artefato. Tente novamente.";
import { useReadOnly } from "@/lib/session/read-only-store";

/**
 * O artefato aberto. No topo: voltar, a cápsula do tipo com o rótulo, o nome em Sans e os fatos (o provedor e o modelo, quando
 * uma IA o escreveu, as tags e, num artefato global, "Catálogo global"). Depois: o conteúdo conforme o tipo, as tarefas em que o artefato aparece com a
 * relação de cada um, e o Registro (criação e última alteração).
 *
 * Editar e excluir valem só para a nota de texto própria, no menu "Mais ações" do topo. Alimento, sono, treino
 * e o catálogo global não têm essas ações.
 */
export function NoteDetailScreen({ userId, noteId }: { userId: string; noteId: string }) {
  const readOnly = useReadOnly();
  const now = useNow();
  const router = useMotionRouter();
  const [artifact, setArtifact] = useState<ArtifactDto | null>(() => artifactCopy(userId, noteId));
  const [state, setState] = useState<LoadState>(artifact ? "ready" : "loading");
  /** O aviso de um puxão que falhou: o artefato fica na tela. */
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const listHref = `/${userId}/notas`;
  const editHref = `/${userId}/notas/${noteId}/editar`;

  const read = useCallback(async () => {
    const loaded = await getArtifact(noteId, artifactCopy(userId, noteId));
    keepArtifactCopy(userId, loaded);
    return loaded;
  }, [userId, noteId]);

  useEffect(() => {
    let cancelled = false;
    // O que ja foi aberto nesta aba aparece na hora; a leitura confirma ou troca.
    const copy = artifactCopy(userId, noteId);
    setArtifact(copy);
    setState(copy ? "ready" : "loading");
    setNotice(null);
    read().then(
      (loaded) => {
        if (cancelled) return;
        setArtifact(loaded);
        setState("ready");
      },
      (error: unknown) => {
        const missing = isMissing(error);
        if (missing) dropArtifactCopy(noteId);
        if (cancelled) return;
        if (copy && !missing) setNotice(REFRESH_FAILURE_MESSAGE);
        else setState(missing ? "missing" : "error");
      },
    );
    return () => { cancelled = true; };
  }, [userId, noteId, read]);

  // Puxar a tela para baixo relê o artefato sem voltar ao "Carregando"; na tela de erro, é o jeito de tentar
  // de novo. A falha não joga fora o que está na tela: fica o aviso. Só o artefato que deixou de existir troca a tela.
  usePullRefresh(useCallback(async () => {
    try {
      setArtifact(await read());
      setState("ready");
      setNotice(null);
    } catch (error) {
      if (isMissing(error)) {
        dropArtifactCopy(noteId);
        setState("missing");
        return;
      }
      setState((current) => (current === "ready" ? current : "error"));
      setNotice(REFRESH_FAILURE_MESSAGE);
    }
  }, [noteId, read]));

  // Um alimento com o cálculo pendente é relido até o servidor terminar (a falha da leitura não derruba a tela).
  const pendingMeal = artifact?.type === "food" && artifact.data.generation?.status === "pending";
  usePendingMealRefresh(Boolean(pendingMeal), async () => {
    setArtifact(await read());
  });

  const frame = { leadLabel: "Resumo do artefato", bodyLabel: "Conteúdo do artefato" };
  const backOnly = <DetailNav label="Navegação do registro" back={<BackLink href={listHref} label="Voltar para Artefatos" />} title="Artefato" />;
  if (state === "missing") {
    return <DetailFrame {...frame} lead={backOnly}><DetailMessage alert>Artefato não encontrado.</DetailMessage></DetailFrame>;
  }
  if (state === "error") {
    return <DetailFrame {...frame} lead={backOnly}><DetailMessage alert>Não foi possível carregar o artefato. Tente novamente.</DetailMessage></DetailFrame>;
  }
  if (state !== "ready" || !artifact) {
    return <DetailFrame {...frame} lead={backOnly}><DetailMessage>Carregando artefato…</DetailMessage></DetailFrame>;
  }

  const tasks = artifact.tasks ?? [];
  const ownsText = isFreeTextArtifact(artifact) && !artifact.global;
  // Skill e agente têm o próprio campo, o pedido de edição do arquivo (`AgentFileEditBar`, dentro do conteúdo).
  const editType = artifact.type === "skill" || artifact.type === "agent" ? null : editEntityTypeOfArtifact(artifact);

  const menu = ownsText && !readOnly ? (
    <DetailMenu label="Mais ações">
      {(close) => (
        <>
          <MenuItem icon={<Pencil {...detailIcon} />} onClick={() => { close(); router.push(editHref); }}>Editar</MenuItem>
          <MenuItem icon={<Trash2 {...detailIcon} />} danger onClick={() => { close(); setConfirmingDelete(true); }}>Excluir</MenuItem>
        </>
      )}
    </DetailMenu>
  ) : null;

  /** Uma linha por tarefa: o ícone do tipo, o nome, a relação (código em mono) e quando a tarefa começa. */
  function taskRow(link: ArtifactTaskLinkDto) {
    const when = now && link.startedAt ? ` · ${whenLabel(link.startedAt, now)}` : "";
    return (
      <LinkRow
        key={link.taskId}
        icon={<TaskKindMark kind={link.kind} showCode={false} tone="brand" />}
        title={link.name}
        sub={`${link.relation}${when}`}
        href={`/${userId}/tarefas/${link.taskId}`}
      />
    );
  }

  return (
    <DetailFrame
      {...frame}
      lead={
        <>
          <DetailNav label="Navegação do registro" back={<BackLink href={listHref} label="Voltar para Artefatos" />} title="Artefato">{menu}</DetailNav>

          <DetailHeading sans eyebrow={<span className={styles.kind}><ArtifactTypeCapsule artifact={artifact} />{artifactTypeName(artifact)}</span>}>{artifact.name}</DetailHeading>

          {artifact.project || artifact.tags.length || artifact.global || artifact.model ? (
            <DetailFacts label="Informações">
              {/* Só leitura: o projeto troca pela edição. */}
              {artifact.project ? <DetailFact label="Projeto"><ProjectDetailLink userId={userId} project={artifact.project} from={`/${userId}/notas/${artifact.id}`} /></DetailFact> : null}
              {artifact.model ? <ModelFacts provider={artifact.model.provider} model={artifact.model.model} /> : null}
              {artifact.tags.length ? <DetailFact label="Tags"><TagPills tags={artifact.tags} label="Tags do artefato" /></DetailFact> : null}
              {artifact.global ? <DetailFact label="Origem">Catálogo global</DetailFact> : null}
            </DetailFacts>
          ) : null}
        </>
      }
    >
      {notice ? <DetailMessage alert>{notice}</DetailMessage> : null}
      <ArtifactContent artifact={artifact} />

      {/* Sem tarefa (ou artefato global), a seção some: só aparece quando há o que mostrar. */}
      {!artifact.global && tasks.length ? (
        <DetailSection title="Tarefas" labelId="nt-tasks" count={tasks.length > 1 ? tasks.length : undefined}>
          <LinkList>{tasks.map(taskRow)}</LinkList>
        </DetailSection>
      ) : null}

      <RecordSection userId={userId} createdByRunId={artifact.createdByRunId} createdAt={artifact.createdAt} updatedAt={artifact.updatedAt} />

      {editType && !readOnly ? (
        <EntityAiEditBar
          userId={userId}
          entityType={editType}
          entityId={artifact.id}
          disabledReason={pendingMeal ? pendingMealEditMessage : undefined}
          onEdited={() => { void read().then(setArtifact, () => undefined); }}
        />
      ) : null}

      {confirmingDelete ? (
        <DeleteNoteDialog
          noteId={artifact.id}
          noteName={artifact.name}
          onClose={() => setConfirmingDelete(false)}
          onDeleted={() => router.replace(listHref)}
        />
      ) : null}
    </DetailFrame>
  );
}

/** O artefato de outro usuário e o inexistente respondem o mesmo 404 (o 403 é a credencial que não o alcança): a tela diz só que não há artefato. */
function isMissing(error: unknown): boolean {
  return error instanceof ApiRequestError && (error.kind === "not_found" || error.kind === "forbidden");
}
