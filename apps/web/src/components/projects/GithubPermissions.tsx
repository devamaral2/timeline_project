"use client";

import type { ChosenRepositoryDto, ExternalWritePermissionDto } from "@repo/contracts/external-writes";
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { DetailSection } from "@/components/detail/detail-parts";
import { ApiError } from "@/lib/api/authed-fetch";
import { listExternalPermissions, removeExternalPermission } from "@/lib/api/external-permissions";
import { listChosenRepositories, removeRepository } from "@/lib/api/external-repositories";
import { REPOSITORIES_TEXTS as TEXTS } from "@/lib/external-repositories/texts";
import { PROJECTS_TEXTS } from "@/lib/projects/texts";
import styles from "./projects.module.css";

interface Grants {
  repositories: ChosenRepositoryDto[];
  permissions: ExternalWritePermissionDto[];
}

/** Uma linha: o repositório em que o agente trabalha sozinho, ou uma operação sempre permitida num deles. */
interface Row {
  key: string;
  action: string;
  repository: string;
  createdAt: string;
  public: boolean | null;
  stillChosen: boolean;
  remove: () => Promise<void>;
}

const day = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });

function rowsOf({ repositories, permissions }: Grants): Row[] {
  return [
    ...[...repositories].sort((a, b) => a.repository.localeCompare(b.repository)).map((item): Row => ({
      key: `chosen/${item.repository}`, action: TEXTS.chosenAction, repository: item.repository, createdAt: item.createdAt, public: item.public,
      stillChosen: false, remove: () => removeRepository(item.repository),
    })),
    ...permissions.map((item): Row => ({
      key: `${item.service}/${item.operation}/${item.target}`, action: item.action, repository: item.target, createdAt: item.createdAt, public: item.public,
      stillChosen: item.freeLine && repositories.some(({ repository }) => repository === item.target), remove: () => removeExternalPermission(item),
    })),
  ];
}

/**
 * Tudo o que o agente faz no GitHub sem perguntar (ADR 0095), numa lista só, com o que se remove em cada linha. Fica em "Projetos" e
 * vale também para o repositório que não está em projeto nenhum: uma liberação nunca fica sem lugar para se tirar. Sem nenhuma, a seção
 * não aparece. `ref` relê a lista (puxar a tela).
 */
export function GithubPermissions({ onExpired, ref }: { onExpired: () => void; ref?: Ref<() => Promise<void>> }) {
  const [grants, setGrants] = useState<Grants>();
  const [failed, setFailed] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState<string>();
  /** O que o leitor de tela anuncia. */
  const [announcement, setAnnouncement] = useState("");
  const round = useRef(0);
  const box = useRef<HTMLDivElement>(null);
  const expire = useRef(onExpired);
  expire.current = onExpired;

  const load = useCallback(async () => {
    const mine = ++round.current;
    try {
      const [chosen, granted] = await Promise.all([listChosenRepositories(), listExternalPermissions()]);
      if (mine !== round.current) return;
      setGrants({ repositories: chosen.repositories, permissions: granted.permissions });
      setFailed(false);
    } catch (error) {
      if (mine !== round.current) return;
      if (error instanceof ApiError && error.status === 401) expire.current();
      else setFailed(true);
    }
  }, []);

  useImperativeHandle(ref, () => load, [load]);

  useEffect(() => {
    void load();
    return () => {
      round.current += 1;
    };
  }, [load]);

  async function remove(row: Row) {
    if (busy) return;
    setBusy(row.key);
    setProblem(undefined);
    try {
      await row.remove();
      // O que acabou de sair vale mais que uma releitura começada antes.
      round.current += 1;
      setGrants((current) => current && {
        repositories: current.repositories.filter((item) => `chosen/${item.repository}` !== row.key),
        permissions: current.permissions.filter((item) => `${item.service}/${item.operation}/${item.target}` !== row.key),
      });
      setAnnouncement(TEXTS.removed(row.action, row.repository));
      // A linha saiu junto com o botão: o foco fica na seção.
      requestAnimationFrame(() => box.current?.focus());
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) expire.current();
      else setProblem(TEXTS.removeFailed(row.action, row.repository));
    } finally {
      setBusy(undefined);
    }
  }

  const rows = grants ? rowsOf(grants) : [];
  const status = <p role="status" className={styles.srOnly}>{announcement}</p>;
  if (!failed && rows.length === 0) return <div ref={box} tabIndex={-1}>{status}</div>;

  return (
    <div ref={box} tabIndex={-1}>
      {status}
      <DetailSection title={TEXTS.permissionsTitle} count={rows.length || undefined} labelId="agente-github">
        {failed ? (
          <>
            <p className={styles.notice} role="alert">{TEXTS.permissionsFailed}</p>
            <button type="button" className={styles.action} onClick={() => void load()}>{PROJECTS_TEXTS.retry}</button>
          </>
        ) : null}
        {problem ? <p className={styles.notice} role="alert">{problem}</p> : null}
        {rows.length ? (
          <>
            <p className={styles.fact}>{TEXTS.permissionsIntro}</p>
            <ul className={styles.list}>
              {rows.map((row) => (
                <li key={row.key} className={styles.row}>
                  <div className={styles.text}>
                    <span className={styles.name}>{row.action}</span>
                    <span className={styles.fact}>{row.repository} · {TEXTS.since(day(row.createdAt))}</span>
                    {row.public === false ? null : <span className={styles.fact} data-alert={row.public || undefined}>{row.public ? TEXTS.publicRow : TEXTS.unknownRow}</span>}
                    {row.stillChosen ? <span className={styles.fact}>{TEXTS.stillChosen}</span> : null}
                  </div>
                  <button type="button" className={styles.action} data-danger aria-label={TEXTS.removeLabel(row.action, row.repository)} disabled={busy === row.key} onClick={() => void remove(row)}>
                    {TEXTS.remove}
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </DetailSection>
    </div>
  );
}
