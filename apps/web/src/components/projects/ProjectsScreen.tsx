"use client";

import type { ProjectSummaryDto } from "@repo/contracts";
import { ChevronRight, Plus } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { BackLink, DetailFrame, DetailHeading, DetailMessage, DetailNav, DetailSection } from "@/components/detail/detail-parts";
import { ApiError } from "@/lib/api/authed-fetch";
import { listProjects } from "@/lib/api/projects";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { projectCodeText, projectSummaryLine } from "@/lib/projects/project-code";
import { projectDetailHref } from "@/lib/projects/project-origin";
import { PROJECTS_TEXTS as TEXTS } from "@/lib/projects/texts";
import { useReadOnly } from "@/lib/session/read-only-store";
import { GithubPermissions } from "./GithubPermissions";
import { ProjectMark } from "./project-line";
import styles from "./projects.module.css";

type LoadState = "loading" | "ready" | "error" | "expired";

/**
 * "Projetos" (Configurações > Projetos, ADR 0103): os projetos da pessoa, com a descrição e onde está o código de cada um, o projeto novo
 * e o que o agente faz no GitHub sem perguntar.
 */
export function ProjectsScreen({ userId }: { userId: string }) {
  const readOnly = useReadOnly();
  const [state, setState] = useState<LoadState>("loading");
  const [projects, setProjects] = useState<ProjectSummaryDto[]>([]);
  const [stale, setStale] = useState(false);
  const round = useRef(0);
  const reloadPermissions = useRef<() => Promise<void>>(null);

  const load = useCallback(async () => {
    const mine = ++round.current;
    try {
      const list = await listProjects();
      if (mine !== round.current) return;
      setProjects(list);
      setStale(false);
      setState("ready");
    } catch (error) {
      if (mine !== round.current) return;
      if (error instanceof ApiError && error.status === 401) return setState("expired");
      setStale(true);
      setState((current) => (current === "ready" ? current : "error"));
    }
  }, []);

  useEffect(() => {
    if (!readOnly) void load();
    return () => {
      round.current += 1;
    };
  }, [load, readOnly]);

  usePullRefresh(useCallback(async () => {
    await Promise.all([load(), reloadPermissions.current?.()]);
  }, [load]), !readOnly);

  const here = `/${userId}/projetos`;
  const frame = {
    leadLabel: "Resumo dos projetos",
    bodyLabel: "Projetos e permissões",
    lead: (
      <div className={styles.headBlock}>
        <DetailNav label="Navegação dos projetos" back={<BackLink href={`/${userId}`} label="Voltar" />} title="Configurações" />
        <DetailHeading eyebrow={TEXTS.eyebrow}>{TEXTS.title}</DetailHeading>
        <p className={styles.intro}>{TEXTS.intro}</p>
      </div>
    ),
  };

  if (readOnly) return <DetailFrame {...frame}><DetailMessage>{TEXTS.visitor}</DetailMessage></DetailFrame>;
  if (state === "loading") return <DetailFrame {...frame}><DetailMessage>{TEXTS.loading}</DetailMessage></DetailFrame>;
  if (state === "expired") {
    return (
      <DetailFrame {...frame}>
        <DetailMessage alert>{TEXTS.sessionExpired}</DetailMessage>
        <Link href="/" className={styles.action}>{TEXTS.signInAgain}</Link>
      </DetailFrame>
    );
  }
  if (state === "error") {
    return (
      <DetailFrame {...frame}>
        <DetailMessage alert>{TEXTS.loadFailed}</DetailMessage>
        <button type="button" className={styles.action} onClick={() => { setState("loading"); void load(); }}>{TEXTS.retry}</button>
      </DetailFrame>
    );
  }

  return (
    <DetailFrame {...frame}>
      {stale ? <p className={styles.notice} role="alert">{TEXTS.loadFailed}</p> : null}
      <Link href={`${here}/novo`} className={styles.action} data-primary><Plus aria-hidden />{TEXTS.create}</Link>
      <DetailSection title={TEXTS.list} count={projects.length} labelId="seus-projetos">
        <ul className={styles.list}>
          {projects.map((project) => {
            const summary = projectSummaryLine(project);
            return (
              <li key={project.id}>
                <Link href={projectDetailHref(userId, project.id, here)} className={styles.rowLink}>
                  <ProjectMark project={project} size={20} />
                  <span className={styles.text}>
                    <span className={styles.name}>{project.name}</span>
                    {summary ? <span className={styles.sub}>{summary}</span> : null}
                    <span className={styles.fact}>{projectCodeText(project)}</span>
                  </span>
                  <ChevronRight aria-hidden />
                </Link>
              </li>
            );
          })}
        </ul>
      </DetailSection>
      <GithubPermissions ref={reloadPermissions} onExpired={() => setState("expired")} />
    </DetailFrame>
  );
}
