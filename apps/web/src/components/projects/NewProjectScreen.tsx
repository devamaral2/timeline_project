"use client";

import type { ProjectDto } from "@repo/contracts";
import { githubRepositoryFrom } from "@repo/contracts/external-writes";
import { GitBranch } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { BackLink, DetailFrame, DetailHeading, DetailMessage, DetailNav } from "@/components/detail/detail-parts";
import { type ChosenFolder, FolderPicker } from "@/components/folders/FolderPicker";
import { ApiError } from "@/lib/api/authed-fetch";
import { ApiRequestError } from "@/lib/api/client-request";
import { openMachineFolder } from "@/lib/api/machines";
import { createProject } from "@/lib/api/projects";
import { FOLDER_TEXTS } from "@/lib/machines/folder-texts";
import { folderFailureText, projectNameValid, suggestedProjectName } from "@/lib/machines/folders";
import { CODE_PLACE_LABELS, CODE_PLACES, type CodePlace } from "@/lib/projects/project-code";
import { projectDetailHref } from "@/lib/projects/project-origin";
import { PROJECTS_TEXTS as TEXTS } from "@/lib/projects/texts";
import { useReadOnly } from "@/lib/session/read-only-store";
import styles from "./projects.module.css";

/** O mesmo limite da API (`MAX_PROJECT_DESCRIPTION_LENGTH`). */
const MAX_DESCRIPTION_LENGTH = 2000;

type Problem = { field: "name" | "repository" | "folder" | "form"; text: string };
/** O projeto que já nasceu e ficou sem a pasta: dali em diante só se liga a pasta, sem criar outro. */
interface Unlinked {
  project: ProjectDto;
  reason: string;
}

const sessionExpired = (error: unknown) => error instanceof ApiError && error.status === 401;

/** "Novo projeto" (ADR 0103): o nome, a descrição e onde está o código, que é um repositório do GitHub, uma pasta do computador ou nada. */
export function NewProjectScreen({ userId }: { userId: string }) {
  const readOnly = useReadOnly();
  const router = useRouter();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [place, setPlace] = useState<CodePlace>("github");
  const [repository, setRepository] = useState("");
  const [folder, setFolder] = useState<ChosenFolder>();
  /** A pasta aberta na escolha: "Criar projeto" a usa mesmo sem o "Usar esta pasta". */
  const [here, setHere] = useState<ChosenFolder>();
  const [problem, setProblem] = useState<Problem>();
  const [busy, setBusy] = useState(false);
  const [unlinked, setUnlinked] = useState<Unlinked>();
  const [expired, setExpired] = useState(false);
  const alive = useRef(true);
  const nameField = useRef<HTMLInputElement>(null);
  const repositoryField = useRef<HTMLInputElement>(null);
  const id = useId();

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const list = `/${userId}/projetos`;
  const pageOf = (project: ProjectDto) => projectDetailHref(userId, project.id, list);

  function fail(next: Problem) {
    setProblem(next);
    if (next.field === "name") nameField.current?.focus();
    if (next.field === "repository") repositoryField.current?.focus();
  }

  /** Liga a pasta ao projeto que acabou de nascer. A falha não desfaz o projeto: a tela passa a dizer isso. */
  async function link(project: ProjectDto, { machine, path }: ChosenFolder) {
    try {
      await openMachineFolder(machine.id, { path, projectId: project.id });
      if (alive.current) router.replace(pageOf(project));
    } catch (error) {
      if (!alive.current) return;
      if (sessionExpired(error)) setExpired(true);
      else setUnlinked({ project, reason: folderFailureText(error) });
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!projectNameValid(name)) return fail({ field: "name", text: TEXTS.nameInvalid });
    const chosen = place === "github" ? githubRepositoryFrom(repository) : undefined;
    if (place === "github" && !chosen) return fail({ field: "repository", text: TEXTS.repositoryInvalid });
    const target = place === "folder" ? folder ?? here : undefined;
    if (place === "folder" && !target) return fail({ field: "folder", text: TEXTS.folderMissing });
    setProblem(undefined);
    if (target) setFolder(target);
    setBusy(true);
    try {
      const project = await createProject({
        name: name.trim(),
        ...(description.trim() ? { description: description.trim() } : {}),
        ...(chosen ? { repository: chosen } : {}),
      });
      if (!alive.current) return;
      if (target) await link(project, target);
      else router.replace(pageOf(project));
    } catch (error) {
      if (!alive.current) return;
      if (sessionExpired(error)) setExpired(true);
      else if (error instanceof ApiRequestError && error.kind === "conflict") fail({ field: "name", text: TEXTS.nameTaken });
      else fail({ field: "form", text: TEXTS.createFailed });
    } finally {
      if (alive.current) setBusy(false);
    }
  }

  async function linkAgain() {
    if (!unlinked || !folder || busy) return;
    setBusy(true);
    await link(unlinked.project, folder);
    if (alive.current) setBusy(false);
  }

  /** Entrar numa pasta responde ao "Escolha uma pasta" que estava à vista. */
  function open(next: ChosenFolder | undefined) {
    setHere(next);
    if (next) setProblem((current) => (current?.field === "folder" ? undefined : current));
  }

  function choose(next: ChosenFolder) {
    setFolder(next);
    setProblem(undefined);
    if (!name.trim()) setName(suggestedProjectName(next.path));
  }

  const frame = {
    leadLabel: "Resumo do projeto novo",
    bodyLabel: "Dados do projeto novo",
    lead: (
      <div className={styles.headBlock}>
        <DetailNav label="Navegação do projeto novo" back={<BackLink href={list} label="Voltar para Projetos" />} title={TEXTS.title} />
        <DetailHeading>{TEXTS.create}</DetailHeading>
      </div>
    ),
  };

  if (readOnly) return <DetailFrame {...frame}><DetailMessage>{TEXTS.visitor}</DetailMessage></DetailFrame>;
  if (expired) {
    return (
      <DetailFrame {...frame}>
        <DetailMessage alert>{TEXTS.sessionExpired}</DetailMessage>
        <Link href="/" className={styles.action}>{TEXTS.signInAgain}</Link>
      </DetailFrame>
    );
  }
  if (unlinked && folder) {
    return (
      <DetailFrame {...frame}>
        <p className={styles.notice} role="alert">{TEXTS.folderNotLinked(unlinked.project.name)} {unlinked.reason}</p>
        <p className={styles.fact}>{FOLDER_TEXTS.chosen(folder.path, folder.machine.name)}</p>
        <div className={styles.actions}>
          <button type="button" className={styles.action} data-primary disabled={busy} onClick={() => void linkAgain()}>{busy ? TEXTS.linking : TEXTS.linkAgain}</button>
          <Link href={pageOf(unlinked.project)} className={styles.action}>{TEXTS.seeProject}</Link>
        </div>
      </DetailFrame>
    );
  }

  const problemOf = (field: Problem["field"]) =>
    problem?.field === field ? <p id={`${id}-${field}-problem`} className={styles.problem} role="alert">{problem.text}</p> : null;
  const invalid = (field: Problem["field"]) => problem?.field === field || undefined;

  return (
    <DetailFrame {...frame}>
      <form className={styles.form} noValidate onSubmit={(event) => void submit(event)}>
        <div className={styles.field}>
          <label className={styles.label} htmlFor={`${id}-name`}>{TEXTS.name}</label>
          <div className={styles.underlineSearch}>
            <input
              ref={nameField}
              id={`${id}-name`}
              value={name}
              autoComplete="off"
              aria-invalid={invalid("name")}
              aria-describedby={invalid("name") && `${id}-name-problem`}
              onChange={(event) => { setName(event.target.value); setProblem(undefined); }}
            />
          </div>
          {problemOf("name")}
        </div>

        <div className={styles.field}>
          <label className={styles.label} htmlFor={`${id}-description`}>{TEXTS.description}</label>
          <textarea
            id={`${id}-description`}
            className={styles.textarea}
            placeholder={TEXTS.descriptionPlaceholder}
            maxLength={MAX_DESCRIPTION_LENGTH}
            rows={4}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </div>

        <fieldset className={styles.field}>
          <legend className={styles.label}>{TEXTS.code}</legend>
          <div className={styles.choices}>
            {CODE_PLACES.map((option) => (
              <label key={option} className={styles.choice}>
                <input type="radio" name={`${id}-place`} checked={place === option} disabled={busy} onChange={() => { setPlace(option); setProblem(undefined); }} />
                {CODE_PLACE_LABELS[option]}
              </label>
            ))}
          </div>
          {place === "github" ? (
            <>
              <label className={styles.label} htmlFor={`${id}-repository`}>{TEXTS.repository}</label>
              <div className={styles.underlineSearch}>
                <GitBranch aria-hidden />
                <input
                  ref={repositoryField}
                  id={`${id}-repository`}
                  value={repository}
                  placeholder={TEXTS.repositoryPlaceholder}
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  aria-invalid={invalid("repository")}
                  aria-describedby={`${id}-repository-${invalid("repository") ? "problem" : "hint"}`}
                  onChange={(event) => { setRepository(event.target.value); setProblem(undefined); }}
                />
              </div>
              {problemOf("repository") ?? <p id={`${id}-repository-hint`} className={styles.fact}>{TEXTS.repositoryHint}</p>}
            </>
          ) : null}
          {place === "none" ? <p className={styles.fact}>{TEXTS.codeNoneHint}</p> : null}
          {place === "folder" ? folder ? (
            <div className={styles.code}>
              <span className={styles.codeName} role="status">{FOLDER_TEXTS.chosen(folder.path, folder.machine.name)}</span>
              <button type="button" className={styles.action} disabled={busy} onClick={() => setFolder(undefined)}>{FOLDER_TEXTS.chooseAnother}</button>
            </div>
          ) : <FolderPicker onUse={choose} onHere={open} onExpired={() => setExpired(true)} /> : null}
          {problemOf("folder")}
        </fieldset>

        {problemOf("form")}
        <button type="submit" className={styles.action} data-primary disabled={busy}>{busy ? TEXTS.submitting : TEXTS.submit}</button>
      </form>
    </DetailFrame>
  );
}
