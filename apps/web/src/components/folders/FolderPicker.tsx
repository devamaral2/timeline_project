"use client";

import type { MachineDto, MachineFoldersDto } from "@repo/contracts";
import { Check, ChevronRight, Folder, FolderGit2, Monitor } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { DetailMessage } from "@/components/detail/detail-parts";
import { OpenCandeia } from "@/components/machines/OpenCandeia";
import { ApiError } from "@/lib/api/authed-fetch";
import { listMachineFolders, listMachines } from "@/lib/api/machines";
import { FOLDER_TEXTS as TEXTS } from "@/lib/machines/folder-texts";
import { firstOnline, folderCrumbs, folderFacts, folderFailureText, folderInside } from "@/lib/machines/folders";
import { seenText } from "@/lib/machines/machines";
import styles from "./folders.module.css";

type MachinesState = { kind: "loading" } | { kind: "error" } | { kind: "ready"; machines: MachineDto[]; readAt: Date };
type FoldersState = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; data: MachineFoldersDto };

/** Uma pasta de um computador: o caminho é relativo à pasta pessoal dele. */
export interface ChosenFolder {
  machine: { id: string; name: string };
  path: string;
}

const sessionExpired = (error: unknown) => error instanceof ApiError && error.status === 401;

/**
 * A escolha de uma pasta do computador (ADR 0102), no projeto novo e nos detalhes do projeto: a pessoa escolhe um computador ligado,
 * navega pelas pastas da pasta pessoal dele e usa uma. Quem lê o disco é o app do computador; aqui só se pede. `children` é o que quem
 * usa tem a dizer ao lado do botão (o erro da ligação). A pasta de outro projeto também serve; só a que já é de `projectId` não se usa
 * de novo. `onHere` diz a pasta em que a pessoa está, `undefined` na pessoal ou na que não abriu: entrar numa pasta já é apontá-la.
 */
export function FolderPicker({ projectId, busy = false, onUse, onHere, onExpired, children }: {
  projectId?: string;
  busy?: boolean;
  onUse: (folder: ChosenFolder) => void;
  onHere?: (folder: ChosenFolder | undefined) => void;
  onExpired: () => void;
  children?: ReactNode;
}) {
  const [machines, setMachines] = useState<MachinesState>({ kind: "loading" });
  const [machineId, setMachineId] = useState<string>();
  const [path, setPath] = useState("");
  const [folders, setFolders] = useState<FoldersState>({ kind: "loading" });
  const round = useRef(0);
  const current = useRef<HTMLButtonElement>(null);
  // Quem usa passa uma função nova a cada desenho: ela não pode refazer a leitura.
  const expire = useRef(onExpired);
  expire.current = onExpired;
  const tellHere = useRef(onHere);
  tellHere.current = onHere;

  const read = useCallback(async (id: string, target: string) => {
    const mine = ++round.current;
    setFolders({ kind: "loading" });
    try {
      const data = await listMachineFolders(id, target);
      if (mine === round.current) setFolders({ kind: "ready", data });
    } catch (error) {
      if (mine !== round.current) return;
      if (sessionExpired(error)) expire.current();
      else setFolders({ kind: "error", message: folderFailureText(error) });
    }
  }, []);

  const go = useCallback((id: string, target: string) => {
    setMachineId(id);
    setPath(target);
    void read(id, target);
  }, [read]);

  /** Lê os computadores e entra no primeiro ligado; diz se havia um. */
  const start = useCallback(async () => {
    const mine = ++round.current;
    try {
      const { machines: list } = await listMachines();
      if (mine !== round.current) return false;
      setMachines({ kind: "ready", machines: list, readAt: new Date() });
      const first = firstOnline(list);
      if (first) go(first.id, "");
      return first !== undefined;
    } catch (error) {
      if (mine !== round.current) return false;
      if (sessionExpired(error)) expire.current();
      else setMachines((state) => (state.kind === "ready" ? state : { kind: "error" }));
      return false;
    }
  }, [go]);

  useEffect(() => {
    void start();
    return () => {
      round.current += 1;
    };
  }, [start]);

  const machine = machines.kind === "ready" ? machines.machines.find((entry) => entry.id === machineId) : undefined;
  const machineName = machine?.name;
  const unread = folders.kind === "error";
  useEffect(() => {
    tellHere.current?.(machineId && machineName && path && !unread ? { machine: { id: machineId, name: machineName }, path } : undefined);
  }, [machineId, machineName, path, unread]);

  /** Entrar numa pasta tira da tela a linha tocada: o foco vai para o fim da trilha. */
  function enter(target: string) {
    if (!machineId) return;
    go(machineId, target);
    requestAnimationFrame(() => current.current?.focus());
  }

  if (machines.kind === "loading") return <DetailMessage>{TEXTS.loadingMachines}</DetailMessage>;
  if (machines.kind === "error" || !machine) {
    const message = machines.kind === "error" ? TEXTS.machinesFailed : machines.machines.length === 0 ? TEXTS.noMachines : TEXTS.allOffline;
    return (
      <div className={styles.openBlock}>
        <DetailMessage alert={machines.kind === "error"}>{message}</DetailMessage>
        {machines.kind === "ready" ? <OpenCandeia check={start} className={styles.action} noteClassName={styles.fact} /> : null}
        <button type="button" className={styles.action} onClick={() => { setMachines({ kind: "loading" }); void start(); }}>{TEXTS.retry}</button>
      </div>
    );
  }

  const crumbs = folderCrumbs(path);
  const owner = folders.kind === "ready" ? folders.data.project : null;
  const mine = owner !== null && owner.id === projectId;

  return (
    <div className={styles.picker}>
      {/* biome-ignore lint/a11y/useSemanticElements: botões que trocam o que se lê, não um grupo de campos. */}
      <div className={styles.list} role="group" aria-label={TEXTS.machines}>
        {machines.machines.map((entry) => (
          <button
            key={entry.id}
            type="button"
            className={styles.machine}
            aria-pressed={entry.id === machineId}
            disabled={!entry.online || busy}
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
                  disabled={busy}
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
        <div className={styles.openBlock}>
          <p className={styles.notice} role="alert">{folders.message}</p>
          <button type="button" className={styles.action} onClick={() => void read(machine.id, path)}>{TEXTS.retry}</button>
        </div>
      ) : null}
      {folders.kind === "ready" ? (
        <>
          <div className={styles.openBlock}>
            {owner ? <p role="status">{mine ? TEXTS.already(owner.name) : TEXTS.shared(owner.name)}</p> : null}
            {mine ? null : path ? (
              <button
                type="button"
                className={styles.action}
                data-primary
                disabled={busy}
                onClick={() => onUse({ machine: { id: machine.id, name: machine.name }, path })}
              >
                {TEXTS.use}
              </button>
            ) : <p className={styles.fact}>{TEXTS.useHint}</p>}
            {children}
          </div>
          {folders.data.folders.length === 0 ? <p className={styles.empty}>{TEXTS.empty}</p> : (
            // biome-ignore lint/a11y/useSemanticElements: botões que entram nas pastas, não um grupo de campos.
            <div className={styles.list} role="group" aria-label={TEXTS.folders}>
              {folders.data.folders.map((folder) => {
                const facts = folderFacts(folder);
                return (
                  <button
                    key={folder.name}
                    type="button"
                    className={styles.folder}
                    data-repository={folder.repository || undefined}
                    aria-label={[TEXTS.enter(folder.name), facts].filter(Boolean).join(", ")}
                    disabled={busy}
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
    </div>
  );
}
