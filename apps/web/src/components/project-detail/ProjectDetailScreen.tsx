"use client";

import type { ArtifactDto, ProjectDetailDto, ProjectInfoDto, TaskCardDto } from "@repo/contracts";
import { Palette, Pencil } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import {
  BackLink, DetailFrame, DetailHeading, DetailMenu, DetailMessage, DetailNav, DetailSection, LinkList, LinkRow, MenuItem, Prose, detailIcon, detailStyles,
} from "@/components/detail/detail-parts";
import { RecordSection } from "@/components/detail/record-section";
import { noteTypeIcon } from "@/components/notes/NoteSheet";
import { ProjectMark } from "@/components/projects/project-line";
import { TaskKindMark } from "@/components/tasks/task-kind-mark";
import { taskStatusName } from "@/components/tasks/task-status-glyph";
import { ApiRequestError } from "@/lib/api/client-request";
import { getProject } from "@/lib/api/projects";
import { artifactTypeName, artifactVisualType } from "@/lib/artifacts/artifact-model";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { whenLabel } from "@/lib/notes/notes-model";
import { projectBackLink } from "@/lib/projects/project-origin";
import { useReadOnly } from "@/lib/session/read-only-store";
import { cardWhenLabel } from "@/lib/tasks/card-text";
import { useNow } from "@/lib/tasks/use-now";
import { ProjectAppearanceForm } from "./ProjectAppearanceForm";
import { ProjectCodeSection } from "./ProjectCodeSection";
import { ProjectDescriptionForm } from "./ProjectDescriptionForm";
import styles from "./project-detail.module.css";

/** Quantas tarefas e quantos artefatos a tela abre mostrando, e quantos cada "Mostrar mais" acrescenta. */
export const PROJECT_LIST_SIZE = 10;

type LoadState = "loading" | "ready" | "missing" | "error";
type EditMode = "none" | "appearance" | "description";
type ListName = "taskLimit" | "artifactLimit";
type Limits = Record<ListName, number>;

const REFRESH_FAILURE_MESSAGE = "Não foi possível atualizar o projeto. Tente novamente.";

/**
 * Os detalhes de um projeto, no molde dos outros detalhes. No topo: voltar para a tarefa ou o artefato de onde se veio
 * e a marca à esquerda do nome na serifa (clicar nela ou escolher no menu abre a edição de aparência). Depois: a
 * aparência (apenas enquanto edita), a descrição, o código, as tarefas, os artefatos e o Registro. Cada lista abre com 10, da
 * mexida mais recentemente para a mais antiga, e cresce de 10 em 10.
 *
 * Chega-se aqui pela linha "Projeto" dos detalhes de uma tarefa ou de um artefato (`ProjectDetailLink`) e pela tela "Projetos" (ADR 0103).
 */
export function ProjectDetailScreen({ userId, projectId, from }: { userId: string; projectId: string; from?: string }) {
  const readOnly = useReadOnly();
  const now = useNow();
  const [project, setProject] = useState<ProjectDetailDto | null>(null);
  const [state, setState] = useState<LoadState>("loading");
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState<EditMode>("none");
  /** A lista que está crescendo; enquanto isso, nenhuma das duas pede mais. */
  const [growing, setGrowing] = useState<ListName | null>(null);
  /** Quantas linhas cada lista mostra. */
  const limits = useRef<Limits>({ taskLimit: PROJECT_LIST_SIZE, artifactLimit: PROJECT_LIST_SIZE });
  const [, setShown] = useState<Limits>(limits.current);

  const show = useCallback((next: Limits) => {
    limits.current = next;
    setShown(next);
  }, []);

  useEffect(() => {
    let cancelled = false;
    getProject(projectId, limits.current).then(
      (loaded) => {
        if (cancelled) return;
        setProject(loaded);
        setState("ready");
      },
      (error: unknown) => {
        if (!cancelled) setState(isMissing(error) ? "missing" : "error");
      },
    );
    return () => { cancelled = true; };
  }, [projectId]);

  usePullRefresh(useCallback(async () => {
    try {
      setProject(await getProject(projectId, limits.current));
      setState("ready");
      setNotice(null);
    } catch (error) {
      if (isMissing(error)) {
        setState("missing");
        return;
      }
      setState((current) => (current === "ready" ? current : "error"));
      setNotice(REFRESH_FAILURE_MESSAGE);
    }
  }, [projectId]));

  async function showMore(list: ListName) {
    const next = { ...limits.current, [list]: limits.current[list] + PROJECT_LIST_SIZE };
    setGrowing(list);
    try {
      setProject(await getProject(projectId, next));
      show(next);
      setNotice(null);
    } catch {
      setNotice(REFRESH_FAILURE_MESSAGE);
    } finally {
      setGrowing(null);
    }
  }

  const back = projectBackLink(userId, from);
  const frame = { leadLabel: "Resumo do projeto", bodyLabel: "Conteúdo do projeto" };
  const nav = (menu?: ReactNode) => (
    <DetailNav label="Navegação do registro" back={<BackLink href={back.href} label={back.label} />} title="Projeto">{menu}</DetailNav>
  );

  if (state !== "ready" || !project) {
    return (
      <DetailFrame {...frame} lead={nav()}>
        {state === "missing" ? <DetailMessage alert>Projeto não encontrado.</DetailMessage>
          : state === "error" ? <DetailMessage alert>Não foi possível carregar o projeto. Tente novamente.</DetailMessage>
          : <DetailMessage>Carregando projeto…</DetailMessage>}
      </DetailFrame>
    );
  }

  const menu = readOnly || editing !== "none" ? null : (
    <DetailMenu label="Mais ações">
      {(close) => (
        <>
          <MenuItem icon={<Palette {...detailIcon} />} onClick={() => { close(); setEditing("appearance"); }}>Editar aparência</MenuItem>
          <MenuItem icon={<Pencil {...detailIcon} />} onClick={() => { close(); setEditing("description"); }}>Editar descrição</MenuItem>
        </>
      )}
    </DetailMenu>
  );

  function taskRow(card: TaskCardDto) {
    const status = taskStatusName("human", card.status ?? null);
    return (
      <LinkRow
        key={card.id}
        icon={<TaskKindMark kind={card.kind} showCode={false} />}
        title={card.name}
        sub={now ? `${status} · ${cardWhenLabel(card, now)}` : status}
        href={`/${userId}/tarefas/${card.id}`}
      />
    );
  }

  function artifactRow(artifact: ArtifactDto) {
    const Icon = noteTypeIcon(artifactVisualType(artifact));
    const type = artifactTypeName(artifact);
    return (
      <LinkRow
        key={artifact.id}
        icon={<Icon {...detailIcon} />}
        title={artifact.name}
        sub={now ? `${type} · ${whenLabel(artifact.updatedAt, now)}` : type}
        href={`/${userId}/notas/${artifact.id}`}
      />
    );
  }

  /** Uma lista do projeto: as primeiras linhas, quantas são ao todo e os botões que a abrem e a recolhem. */
  function list<T>(name: ListName, title: string, empty: string, data: { items: T[]; total: number }, row: (item: T) => ReactNode) {
    const items = data.items.slice(0, limits.current[name]);
    const hidden = data.total - items.length;
    const expanded = items.length > PROJECT_LIST_SIZE;
    return (
      <DetailSection title={title} labelId={`project-${name}`} count={data.total || undefined}>
        {items.length ? <div data-nav-open><LinkList>{items.map(row)}</LinkList></div> : <p className={styles.empty}>{empty}</p>}
        {hidden > 0 || expanded ? (
          <div className={styles.listActions}>
            {hidden > 0 ? (
              <button type="button" className={detailStyles.readMore} disabled={growing !== null} onClick={() => void showMore(name)}>
                {growing === name ? "Carregando…" : `Mostrar mais ${Math.min(hidden, PROJECT_LIST_SIZE)}`}
              </button>
            ) : null}
            {expanded ? (
              <button type="button" className={detailStyles.readMore} disabled={growing !== null} onClick={() => show({ ...limits.current, [name]: PROJECT_LIST_SIZE })}>
                Mostrar menos
              </button>
            ) : null}
          </div>
        ) : null}
      </DetailSection>
    );
  }

  function applySaved(saved: ProjectInfoDto) {
    setProject((current) => (current ? withInfo(current, saved) : current));
    setEditing("none");
  }

  /** O repositório muda sem fechar o que a pessoa estiver editando em outra parte da tela. */
  function applyCode(change: (current: ProjectDetailDto) => ProjectDetailDto) {
    setProject((current) => (current ? change(current) : current));
  }

  return (
    <DetailFrame
      {...frame}
      lead={
        <>
          {nav(menu)}
          <div className={styles.titleRow}>
            {readOnly ? (
              <span className={styles.titleMark}><ProjectMark project={project} size={24} /></span>
            ) : (
              <button
                type="button"
                className={styles.titleMarkButton}
                aria-label="Editar aparência"
                aria-expanded={editing === "appearance"}
                disabled={editing !== "none"}
                onClick={() => setEditing("appearance")}
              >
                <ProjectMark project={project} size={24} />
              </button>
            )}
            <DetailHeading>{project.name}</DetailHeading>
          </div>
        </>
      }
    >
      {notice ? <DetailMessage alert>{notice}</DetailMessage> : null}

      {editing === "appearance" ? (
        <DetailSection title="Aparência" labelId="project-appearance">
          <ProjectAppearanceForm
            project={project}
            onCancel={() => setEditing("none")}
            onSaved={applySaved}
          />
        </DetailSection>
      ) : null}

      <DetailSection title="Descrição" labelId="project-description">
        {editing === "description" ? (
          <ProjectDescriptionForm
            projectId={project.id}
            description={project.description}
            onCancel={() => setEditing("none")}
            onSaved={applySaved}
          />
        ) : project.description ? (
          <div className={detailStyles.descriptionBlock}><Prose clamp>{project.description}</Prose></div>
        ) : (
          <div>
            <p className={styles.empty}>Este projeto ainda não tem descrição.</p>
            {readOnly ? null : <button type="button" className={detailStyles.readMore} onClick={() => setEditing("description")}>Adicionar descrição</button>}
          </div>
        )}
      </DetailSection>

      <ProjectCodeSection
        userId={userId}
        project={project}
        readOnly={readOnly}
        onSaved={(saved) => applyCode((current) => withInfo(current, saved))}
        onLinked={(computer) => applyCode((current) => ({ ...current, computers: [...current.computers.filter(({ id }) => id !== computer.id), computer] }))}
      />

      {list("taskLimit", "Tarefas", "Nenhuma tarefa neste projeto.", project.tasks, taskRow)}
      {list("artifactLimit", "Artefatos", "Nenhum artefato neste projeto.", project.artifacts, artifactRow)}

      <RecordSection createdAt={project.createdAt} updatedAt={project.updatedAt} />
    </DetailFrame>
  );
}

/**
 * O que a API gravou no lugar do que havia, com as listas e os computadores que a resposta não traz. Não é uma soma dos dois: a cor automática vem
 * sem o campo `color`, e a antiga não pode sobrar.
 */
function withInfo({ computers, tasks, artifacts }: ProjectDetailDto, saved: ProjectInfoDto): ProjectDetailDto {
  return { ...saved, computers, tasks, artifacts };
}

/** O projeto de outro usuário e o que não existe respondem igual; o visitante do link recebe 403. */
function isMissing(error: unknown): boolean {
  return error instanceof ApiRequestError && (error.kind === "not_found" || error.kind === "forbidden");
}
