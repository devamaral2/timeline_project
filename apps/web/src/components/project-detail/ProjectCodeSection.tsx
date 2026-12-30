"use client";

import type { ProjectDetailDto, ProjectInfoDto } from "@repo/contracts";
import { type ChosenRepositoryDto, githubRepositoryFrom } from "@repo/contracts/external-writes";
import { GitBranch } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { DetailSection } from "@/components/detail/detail-parts";
import { type ChosenFolder, FolderPicker } from "@/components/folders/FolderPicker";
import styles from "@/components/projects/projects.module.css";
import { ConfirmRemoveDialog } from "@/components/providers/confirm-remove-dialog";
import { modelSettingsHref } from "@/lib/agent-chat/model-settings";
import { chooseRepository, listChosenRepositories, removeRepository, RepositoryConfirmationError } from "@/lib/api/external-repositories";
import { openMachineFolder } from "@/lib/api/machines";
import { updateProject } from "@/lib/api/projects";
import { REPOSITORIES_TEXTS } from "@/lib/external-repositories/texts";
import { FOLDER_TEXTS } from "@/lib/machines/folder-texts";
import { folderFailureText, needsReplace } from "@/lib/machines/folders";
import { githubPage } from "@/lib/projects/project-code";
import { PROJECTS_TEXTS as TEXTS } from "@/lib/projects/texts";

type Computer = ProjectDetailDto["computers"][number];

/**
 * "Código" nos detalhes do projeto (ADR 0103): o repositório do GitHub e os computadores em que o projeto tem uma pasta. Ligar o repositório é
 * só um dado; deixar o agente escrever nele sem perguntar é a chave ao lado (ADR 0095), que nasce desligada.
 */
export function ProjectCodeSection({ userId, project, readOnly, onSaved, onLinked }: {
  userId: string;
  project: ProjectDetailDto;
  readOnly: boolean;
  onSaved: (saved: ProjectInfoDto) => void;
  onLinked: (computer: Computer) => void;
}) {
  return (
    <DetailSection title={TEXTS.codeTitle} labelId="project-code">
      <RepositoryCode userId={userId} project={project} readOnly={readOnly} onSaved={onSaved} />
      <FolderCode project={project} readOnly={readOnly} onLinked={onLinked} />
    </DetailSection>
  );
}

function RepositoryCode({ userId, project, readOnly, onSaved }: {
  userId: string; project: ProjectDetailDto; readOnly: boolean; onSaved: (saved: ProjectInfoDto) => void;
}) {
  const { repository } = project;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  /** Cada falha relê a chave: a revogação pode ter valido antes de o projeto recusar a mudança. */
  const [attempt, setAttempt] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  const change = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (editing) field.current?.focus();
  }, [editing]);

  /**
   * Grava o repositório novo, ou nenhum. O agente deixa antes de trabalhar sozinho no que sai: se a revogação falhar, nada muda, e a
   * liberação nunca sobra num repositório que a pessoa acabou de tirar.
   */
  async function save(next: string | null) {
    if (busy) return;
    setBusy(true);
    setProblem(undefined);
    try {
      if (repository && repository !== next) {
        const { repositories } = await listChosenRepositories();
        if (repositories.some((item) => item.repository === repository)) await removeRepository(repository);
      }
      onSaved(await updateProject(project.id, { repository: next }));
      setEditing(false);
      requestAnimationFrame(() => change.current?.focus());
    } catch {
      setProblem(TEXTS.repositoryFailed);
      setAttempt((current) => current + 1);
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const next = githubRepositoryFrom(draft);
    if (next) void save(next);
    else setProblem(TEXTS.repositoryInvalid);
  }

  if (editing) {
    return (
      <form className={styles.code} noValidate onSubmit={submit}>
        <label className={styles.label} htmlFor={id}>{TEXTS.repository}</label>
        <div className={styles.underlineSearch}>
          <GitBranch aria-hidden />
          <input
            ref={field}
            id={id}
            value={draft}
            placeholder={TEXTS.repositoryPlaceholder}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? `${id}-problem` : undefined}
            onChange={(event) => { setDraft(event.target.value); setProblem(undefined); }}
          />
        </div>
        {problem ? <p id={`${id}-problem`} className={styles.problem} role="alert">{problem}</p> : null}
        <div className={styles.actions}>
          <button type="submit" className={styles.action} data-primary disabled={busy}>{busy ? TEXTS.saving : TEXTS.save}</button>
          <button type="button" className={styles.action} disabled={busy} onClick={() => { setEditing(false); setProblem(undefined); requestAnimationFrame(() => change.current?.focus()); }}>{TEXTS.cancel}</button>
        </div>
      </form>
    );
  }

  return (
    <div className={styles.code}>
      {repository ? (
        <a href={githubPage(repository)} target="_blank" rel="noreferrer" className={styles.codeName} aria-label={TEXTS.repositoryOpen(repository)}>{repository}</a>
      ) : <p className={styles.fact}>{TEXTS.repositoryNone}</p>}
      {repository && !readOnly ? <Autonomy key={`${repository}:${attempt}`} userId={userId} repository={repository} /> : null}
      {problem ? <p className={styles.problem} role="alert">{problem}</p> : null}
      {readOnly ? null : (
        <div className={styles.actions}>
          <button ref={change} type="button" className={styles.action} disabled={busy} onClick={() => { setDraft(repository ?? ""); setProblem(undefined); setEditing(true); }}>
            {repository ? TEXTS.repositoryChange : TEXTS.repositoryAdd}
          </button>
          {repository ? <button type="button" className={styles.action} data-danger disabled={busy} onClick={() => void save(null)}>{TEXTS.repositoryRemove}</button> : null}
        </div>
      )}
    </div>
  );
}

/** `null`: o agente pergunta antes de escrever. */
type AutonomyState = { kind: "loading" } | { kind: "unknown" } | { kind: "ready"; chosen: ChosenRepositoryDto | null };

/** A chave "trabalha sozinho" de um repositório (ADR 0095). O público, ou o que não deu para conferir, só entra depois do aviso, que o servidor exige. */
function Autonomy({ userId, repository }: { userId: string; repository: string }) {
  const [state, setState] = useState<AutonomyState>({ kind: "loading" });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(false);
  const [warning, setWarning] = useState<RepositoryConfirmationError["reason"]>();
  const button = useRef<HTMLButtonElement>(null);
  const alive = useRef(true);
  const id = useId();

  const load = useCallback(async () => {
    setState({ kind: "loading" });
    try {
      const { repositories } = await listChosenRepositories();
      if (alive.current) setState({ kind: "ready", chosen: repositories.find((item) => item.repository === repository) ?? null });
    } catch {
      if (alive.current) setState({ kind: "unknown" });
    }
  }, [repository]);

  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  const closeWarning = () => {
    setWarning(undefined);
    requestAnimationFrame(() => button.current?.focus());
  };

  async function turn(on: boolean, confirmed = false) {
    if (busy) return;
    setBusy(true);
    setProblem(false);
    try {
      const chosen = on ? await chooseRepository(repository, confirmed) : (await removeRepository(repository), null);
      if (!alive.current) return;
      setState({ kind: "ready", chosen });
      if (confirmed) closeWarning();
    } catch (error) {
      if (!alive.current) return;
      if (error instanceof RepositoryConfirmationError) setWarning(error.reason);
      else setProblem(true);
    } finally {
      if (alive.current) setBusy(false);
    }
  }

  if (state.kind === "unknown") {
    return (
      <>
        <p className={styles.problem} role="alert">{REPOSITORIES_TEXTS.autonomyUnknown}</p>
        <button type="button" className={styles.action} onClick={() => void load()}>{TEXTS.retry}</button>
      </>
    );
  }

  const chosen = state.kind === "ready" ? state.chosen : null;
  return (
    <>
      <button
        ref={button}
        type="button"
        role="switch"
        className={styles.switch}
        aria-checked={chosen !== null}
        aria-labelledby={`${id}-name`}
        aria-describedby={`${id}-hint`}
        disabled={state.kind === "loading" || busy}
        onClick={() => void turn(chosen === null)}
      >
        <span id={`${id}-name`}>{REPOSITORIES_TEXTS.autonomous}</span>
        <span className={styles.track} aria-hidden><span className={styles.knob} /></span>
      </button>
      <p id={`${id}-hint`} className={styles.fact}>{REPOSITORIES_TEXTS.intro}</p>
      {chosen ? (
        <>
          {chosen.public === false ? null : <p className={styles.fact} data-alert={chosen.public || undefined}>{chosen.public ? REPOSITORIES_TEXTS.publicRow : REPOSITORIES_TEXTS.unknownRow}</p>}
          <p className={styles.fact}>{REPOSITORIES_TEXTS.advice}</p>
          <Link href={modelSettingsHref(userId)} className={styles.action}>{REPOSITORIES_TEXTS.openProviders}</Link>
        </>
      ) : null}
      {problem && !warning ? <p className={styles.problem} role="alert">{REPOSITORIES_TEXTS.autonomyFailed}</p> : null}
      {warning ? (
        <ConfirmRemoveDialog
          texts={{
            title: REPOSITORIES_TEXTS.confirmTitle(repository),
            note: warning === "public" ? REPOSITORIES_TEXTS.publicWarning : REPOSITORIES_TEXTS.unknownWarning,
            confirm: REPOSITORIES_TEXTS.confirm,
            busy: REPOSITORIES_TEXTS.busy,
            failed: REPOSITORIES_TEXTS.autonomyFailed,
            cancel: REPOSITORIES_TEXTS.cancel,
          }}
          busy={busy}
          failed={problem}
          onConfirm={() => void turn(true, true)}
          onCancel={() => { setProblem(false); closeWarning(); }}
        />
      ) : null}
    </>
  );
}

function FolderCode({ project, readOnly, onLinked }: { project: ProjectDetailDto; readOnly: boolean; onLinked: (computer: Computer) => void }) {
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [replacing, setReplacing] = useState<ChosenFolder>();
  const [linked, setLinked] = useState<string>();
  const button = useRef<HTMLButtonElement>(null);
  const { computers } = project;

  function close() {
    setPicking(false);
    setProblem(undefined);
    requestAnimationFrame(() => button.current?.focus());
  }

  async function link(folder: ChosenFolder, replace: boolean) {
    if (busy) return;
    setBusy(true);
    setProblem(undefined);
    try {
      await openMachineFolder(folder.machine.id, { path: folder.path, projectId: project.id, ...(replace ? { replace } : {}) });
      setReplacing(undefined);
      setLinked(TEXTS.folderLinked(folder.machine.name));
      onLinked(folder.machine);
      close();
    } catch (error) {
      if (!replace && needsReplace(error)) setReplacing(folder);
      else {
        setReplacing(undefined);
        setProblem(folderFailureText(error));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.code}>
      {computers.length ? computers.map(({ id, name }) => <span key={id} className={styles.codeName}>{TEXTS.folderOn(name)}</span>) : <p className={styles.fact}>{TEXTS.folderNone}</p>}
      {linked ? <p className={styles.fact} role="status">{linked}</p> : null}
      {picking ? (
        <>
          <FolderPicker projectId={project.id} busy={busy} onUse={(folder) => void link(folder, false)} onExpired={() => { close(); setProblem(TEXTS.sessionExpired); }}>
            {problem ? <p className={styles.problem} role="alert">{problem}</p> : null}
          </FolderPicker>
          <button type="button" className={styles.action} disabled={busy} onClick={close}>{TEXTS.cancel}</button>
        </>
      ) : (
        <>
          {problem ? <p className={styles.problem} role="alert">{problem}</p> : null}
          {readOnly ? null : (
            <button ref={button} type="button" className={styles.action} onClick={() => { setLinked(undefined); setProblem(undefined); setPicking(true); }}>
              {computers.length ? TEXTS.folderChange : TEXTS.folderChoose}
            </button>
          )}
        </>
      )}
      {replacing ? (
        <ConfirmRemoveDialog
          texts={{
            title: FOLDER_TEXTS.replaceTitle(project.name), note: FOLDER_TEXTS.replaceNote, confirm: FOLDER_TEXTS.replace, busy: FOLDER_TEXTS.replacing,
            failed: FOLDER_TEXTS.failed, cancel: FOLDER_TEXTS.cancel,
          }}
          busy={busy}
          failed={false}
          onConfirm={() => void link(replacing, true)}
          onCancel={() => setReplacing(undefined)}
        />
      ) : null}
    </div>
  );
}
