"use client";

import type { MachineDto, MachineFoldersDto, ProjectDto } from "@repo/contracts";
import { Check, ChevronRight, Folder, FolderGit2, Monitor } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { BackLink, DetailFrame, DetailHeading, DetailMessage, DetailNav, DetailSection } from "@/components/detail/detail-parts";
import { OpenCandeia } from "@/components/machines/OpenCandeia";
import { ConfirmRemoveDialog } from "@/components/providers/confirm-remove-dialog";
import { ApiError } from "@/lib/api/authed-fetch";
import { listMachineFolders, listMachines, openMachineFolder } from "@/lib/api/machines";
import { FOLDER_TEXTS as TEXTS } from "@/lib/machines/folder-texts";
import {
  firstOnline, folderCrumbs, folderFacts, folderFailureText, folderInside, needsReplace, projectNameValid, suggestedProjectName,
} from "@/lib/machines/folders";
import { seenText } from "@/lib/machines/machines";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { projectDetailHref } from "@/lib/projects/project-origin";
import { useReadOnly } from "@/lib/session/read-only-store";
import styles from "./folders.module.css";

type MachinesState = { kind: "loading" } | { kind: "error" } | { kind: "expired" } | { kind: "ready"; machines: MachineDto[]; readAt: Date };
type FoldersState = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; data: MachineFoldersDto };

const sessionExpired = (error: unknown) => error instanceof ApiError && error.status === 401;

/**
 * "Abrir pasta" (Configurações > Abrir pasta, ADR 0098): a pessoa escolhe um computador ligado, navega pelas pastas da pasta pessoal
 * dele e abre uma, que vira um projeto ligado a ela naquele computador. Quem lê o disco é o app do computador; aqui só se pede.
 */
export function FoldersScreen({ userId }: { userId: string }) {
  const readOnly = useReadOnly();
  const [machines, setMachines] = useState<MachinesState>({ kind: "loading" });
  const [machineId, setMachineId] = useState<string>();
  const [path, setPath] = useState("");
  const [folders, setFolders] = useState<FoldersState>({ kind: "loading" });
  /** O projeto que a pessoa acabou de abrir, com a pasta em que está: some ao sair dela. */
  const [opened, setOpened] = useState<ProjectDto | null>(null);
  const round = useRef(0);
  const current = useRef<HTMLButtonElement>(null);

  const expire = useCallback(() => setMachines({ kind: "expired" }), []);

  const read = useCallback(async (id: string, target: string) => {
    const mine = ++round.current;
    setFolders({ kind: "loading" });
    try {
      const data = await listMachineFolders(id, target);
      if (mine === round.current) setFolders({ kind: "ready", data });
    } catch (error) {
      if (mine !== round.current) return;
      if (sessionExpired(error)) expire();
      else setFolders({ kind: "error", message: folderFailureText(error) });
    }
  }, [expire]);

  const go = useCallback((id: string, target: string) => {
    setMachineId(id);
    setPath(target);
    setOpened(null);
    void read(id, target);
  }, [read]);

  const load = useCallback(async () => {
    try {
      const { machines: list } = await listMachines();
      setMachines({ kind: "ready", machines: list, readAt: new Date() });
      return list;
    } catch (error) {
      if (sessionExpired(error)) expire();
      else setMachines((state) => (state.kind === "ready" ? state : { kind: "error" }));
      return undefined;
    }
  }, [expire]);

  /** Lê os computadores e entra no primeiro ligado; diz se havia um. */
  const start = useCallback(async () => {
    const first = firstOnline((await load()) ?? []);
    if (first) go(first.id, "");
    return first !== undefined;
  }, [load, go]);

  useEffect(() => {
    if (!readOnly) void start();
    return () => {
      round.current += 1;
    };
  }, [readOnly, start]);

  usePullRefresh(useCallback(async () => {
    if (!machineId) {
      await start();
      return;
    }
    await Promise.all([load(), read(machineId, path)]);
  }, [load, machineId, path, read, start]), !readOnly);

  /** Entrar numa pasta tira da tela a linha tocada: o foco vai para o fim da trilha. */
  function enter(target: string) {
    if (!machineId) return;
    go(machineId, target);
    requestAnimationFrame(() => current.current?.focus());
  }

  const lead = (
    <div className={styles.headBlock}>
      <DetailNav label="Navegação de abrir pasta" back={<BackLink href={`/${userId}`} label="Voltar" />} title="Configurações" />
      <DetailHeading eyebrow={TEXTS.eyebrow}>{TEXTS.title}</DetailHeading>
      <p className={styles.intro}>{TEXTS.intro}</p>
    </div>
  );
  const frame = { leadLabel: "Resumo de abrir pasta", bodyLabel: "Pastas do computador", lead };

  if (readOnly) return <DetailFrame {...frame}><DetailMessage>{TEXTS.visitor}</DetailMessage></DetailFrame>;
  if (machines.kind === "loading") return <DetailFrame {...frame}><DetailMessage>{TEXTS.loadingMachines}</DetailMessage></DetailFrame>;
  if (machines.kind === "expired") {
    return (
      <DetailFrame {...frame}>
        <DetailMessage alert>{TEXTS.sessionExpired}</DetailMessage>
        <Link href="/" className={styles.action}>{TEXTS.signInAgain}</Link>
      </DetailFrame>
    );
  }
  if (machines.kind === "error" || machines.machines.length === 0 || (!machineId && !firstOnline(machines.machines))) {
    const message = machines.kind === "error" ? TEXTS.machinesFailed : machines.machines.length === 0 ? TEXTS.noMachines : TEXTS.allOffline;
    return (
      <DetailFrame {...frame}>
        <DetailMessage alert={machines.kind === "error"}>{message}</DetailMessage>
        {machines.kind === "ready" ? <OpenCandeia check={start} className={styles.action} noteClassName={styles.fact} /> : null}
        <button type="button" className={styles.action} onClick={() => { setMachines({ kind: "loading" }); void start(); }}>{TEXTS.retry}</button>
      </DetailFrame>
    );
  }

  const machine = machines.machines.find((entry) => entry.id === machineId);
  const crumbs = folderCrumbs(path);

  return (
    <DetailFrame {...frame}>
      <DetailSection title={TEXTS.machines} labelId="pastas-computador">
        <div className={styles.list}>
          {machines.machines.map((entry) => (
            <button
              key={entry.id}
              type="button"
              className={styles.machine}
              aria-pressed={entry.id === machineId}
              disabled={!entry.online}
              onClick={() => go(entry.id, "")}
            >
              <Monitor aria-hidden />
              <span className={styles.text}>
                <span className={styles.name}>{entry.name}</span>
                <span className={styles.fact}>{entry.online ? TEXTS.online : TEXTS.offline(seenText(entry.lastSeenAt, machines.readAt))}</span>
              </span>
              {entry.id === machineId ? <Check aria-hidden /> : null}
            </button>
          ))}
        </div>
      </DetailSection>

      <DetailSection title={TEXTS.folders} labelId="pastas-lista">
        <nav aria-label={TEXTS.path}>
          <ol className={styles.crumbs}>
            {crumbs.map((crumb, index) => {
              const last = index === crumbs.length - 1;
              return (
                <li key={crumb.path}>
                  {index > 0 ? <ChevronRight aria-hidden /> : null}
                  <button
                    ref={last ? current : undefined}
                    type="button"
                    className={styles.crumb}
                    aria-current={last ? "location" : undefined}
                    onClick={last ? undefined : () => enter(crumb.path)}
                  >
                    {crumb.name}
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>

        {folders.kind === "loading" ? <DetailMessage>{TEXTS.loading}</DetailMessage> : null}
        {folders.kind === "error" ? (
          <>
            <p className={styles.notice} role="alert">{folders.message}</p>
            <button type="button" className={styles.action} onClick={() => machineId && void read(machineId, path)}>{TEXTS.retry}</button>
          </>
        ) : null}
        {folders.kind === "ready" && machineId ? (
          <>
            {opened || folders.data.project ? (
              <div className={styles.openBlock}>
                <p role="status">
                  {opened ? TEXTS.opened(opened.name, machine?.name ?? "computador") : TEXTS.already(folders.data.project?.name ?? "")}
                </p>
                <Link href={projectDetailHref(userId, (opened ?? folders.data.project as ProjectDto).id, `/${userId}/pastas`)} className={styles.action} data-primary>
                  {TEXTS.seeProject}
                </Link>
              </div>
            ) : path ? (
              <OpenFolderForm key={`${machineId}:${path}`} machineId={machineId} path={path} onOpened={setOpened} onExpired={expire} />
            ) : null}
            {folders.data.folders.length === 0 ? <p className={styles.empty}>{TEXTS.empty}</p> : (
              <div className={styles.list}>
                {folders.data.folders.map((folder) => {
                  const facts = folderFacts(folder);
                  return (
                    <button
                      key={folder.name}
                      type="button"
                      className={styles.folder}
                      data-repository={folder.repository || undefined}
                      aria-label={[TEXTS.enter(folder.name), facts].filter(Boolean).join(", ")}
                      onClick={() => enter(folderInside(path, folder.name))}
                    >
                      {folder.repository ? <FolderGit2 aria-hidden /> : <Folder aria-hidden />}
                      <span className={styles.text}>
                        <span className={styles.name}>{folder.name}</span>
                        {facts ? <span className={styles.fact}>{facts}</span> : null}
                      </span>
                      <ChevronRight aria-hidden />
                    </button>
                  );
                })}
              </div>
            )}
            {folders.data.truncated ? <p className={styles.fact}>{TEXTS.truncated(folders.data.folders.length)}</p> : null}
          </>
        ) : null}
      </DetailSection>
    </DetailFrame>
  );
}

/** Abrir a pasta em que se está: o nome do projeto, que já vem com o da pasta, e a troca da pasta de um projeto que tinha outra. */
function OpenFolderForm({ machineId, path, onOpened, onExpired }: { machineId: string; path: string; onOpened: (project: ProjectDto) => void; onExpired: () => void }) {
  const [name, setName] = useState(() => suggestedProjectName(path));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [replacing, setReplacing] = useState(false);
  const alive = useRef(true);
  const field = useRef<HTMLInputElement>(null);
  const id = useId();

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  async function open(replace: boolean) {
    if (busy) return;
    setBusy(true);
    setProblem(undefined);
    try {
      const { project } = await openMachineFolder(machineId, { path, name: name.trim(), ...(replace ? { replace } : {}) });
      if (alive.current) onOpened(project);
    } catch (error) {
      if (!alive.current) return;
      if (sessionExpired(error)) onExpired();
      else if (!replace && needsReplace(error)) setReplacing(true);
      else {
        setReplacing(false);
        setProblem(folderFailureText(error));
      }
    } finally {
      if (alive.current) setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!projectNameValid(name)) return setProblem(TEXTS.nameInvalid);
    void open(false);
  }

  return (
    <form className={styles.openBlock} noValidate onSubmit={submit}>
      <label className={styles.label} htmlFor={id}>{TEXTS.name}</label>
      <div className={styles.fields}>
        <div className={styles.underlineSearch}>
          <input
            ref={field}
            id={id}
            value={name}
            autoComplete="off"
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? `${id}-problem` : `${id}-hint`}
            onChange={(event) => { setName(event.target.value); setProblem(undefined); }}
          />
        </div>
        <button type="submit" className={styles.action} data-primary disabled={busy}>{busy ? TEXTS.opening : TEXTS.open}</button>
      </div>
      {problem ? <p id={`${id}-problem`} className={styles.problem} role="alert">{problem}</p> : <p id={`${id}-hint`} className={styles.fact}>{TEXTS.openHint}</p>}
      {replacing ? (
        <ConfirmRemoveDialog
          texts={{ title: TEXTS.replaceTitle(name.trim()), note: TEXTS.replaceNote, confirm: TEXTS.replace, busy: TEXTS.opening, failed: TEXTS.failed, cancel: TEXTS.cancel }}
          busy={busy}
          failed={false}
          onConfirm={() => void open(true)}
          onCancel={() => { setReplacing(false); requestAnimationFrame(() => field.current?.focus()); }}
        />
      ) : null}
    </form>
  );
}
