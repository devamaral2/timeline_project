"use client";

import type { ChosenRepositoryDto, ExternalWritePermissionDto } from "@repo/contracts/external-writes";
import { githubRepository } from "@repo/contracts/external-writes";
import { GitBranch } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { BackLink, DetailFrame, DetailHeading, DetailMessage, DetailNav, DetailSection } from "@/components/detail/detail-parts";
import { ConfirmRemoveDialog } from "@/components/providers/confirm-remove-dialog";
import { modelSettingsHref } from "@/lib/agent-chat/model-settings";
import { ApiError } from "@/lib/api/authed-fetch";
import { listExternalPermissions, removeExternalPermission } from "@/lib/api/external-permissions";
import { chooseRepository, listChosenRepositories, removeRepository, RepositoryConfirmationError } from "@/lib/api/external-repositories";
import { REPOSITORIES_TEXTS as TEXTS } from "@/lib/external-repositories/texts";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { useReadOnly } from "@/lib/session/read-only-store";
import styles from "./repositories.module.css";

type LoadState = "loading" | "ready" | "error" | "expired";

interface Warning {
  repository: string;
  reason: RepositoryConfirmationError["reason"];
  busy: boolean;
  failed: boolean;
}

const sessionExpired = (error: unknown) => error instanceof ApiError && error.status === 401;
const day = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });
const byName = (a: ChosenRepositoryDto, b: ChosenRepositoryDto) => a.repository.localeCompare(b.repository);
const permissionKey = (permission: ExternalWritePermissionDto) => `${permission.service}/${permission.operation}/${permission.target}`;

/**
 * "Repositórios" (Configurações > Repositórios): onde o agente trabalha sozinho no GitHub e o que a pessoa sempre permitiu
 * (ADR 0095). O repositório público, ou o que não deu para conferir, só entra depois do aviso, que o servidor exige.
 */
export function RepositoriesScreen({ userId }: { userId: string }) {
  const readOnly = useReadOnly();
  const [state, setState] = useState<LoadState>("loading");
  const [repositories, setRepositories] = useState<ChosenRepositoryDto[]>([]);
  const [listError, setListError] = useState(false);
  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [warning, setWarning] = useState<Warning | null>(null);
  const [removeProblem, setRemoveProblem] = useState<string>();
  const [permissions, setPermissions] = useState<ExternalWritePermissionDto[]>([]);
  const [permissionProblem, setPermissionProblem] = useState<string>();
  /** O que o leitor de tela anuncia (escolhido, removido). */
  const [announcement, setAnnouncement] = useState("");
  const round = useRef(0);
  const field = useRef<HTMLInputElement>(null);
  const fieldId = useId();

  const load = useCallback(async () => {
    const mine = ++round.current;
    try {
      const [chosen, granted] = await Promise.all([listChosenRepositories(), listExternalPermissions()]);
      if (mine !== round.current) return;
      setRepositories(chosen.repositories);
      setPermissions(granted.permissions);
      setListError(false);
      setState("ready");
    } catch (error) {
      if (mine !== round.current) return;
      if (sessionExpired(error)) return setState("expired");
      setListError(true);
      setState((current) => (current === "ready" ? current : "error"));
    }
  }, []);

  useEffect(() => {
    if (!readOnly) void load();
  }, [load, readOnly]);

  usePullRefresh(load, !readOnly);

  function chosen(saved: ChosenRepositoryDto) {
    // O que acabou de mudar vale mais que uma releitura começada antes.
    round.current += 1;
    setRepositories((current) => [...current.filter((item) => item.repository !== saved.repository), saved].sort(byName));
    setDraft("");
    setWarning(null);
    setAnnouncement(TEXTS.added(saved.repository));
    field.current?.focus();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (adding) return;
    const value = draft.trim();
    const [owner, repo, ...rest] = value.split("/");
    if (rest.length > 0 || !githubRepository(owner, repo)) return setProblem(TEXTS.invalid);
    setProblem(undefined);
    setAdding(true);
    try {
      chosen(await chooseRepository(value));
    } catch (error) {
      if (error instanceof RepositoryConfirmationError) setWarning({ repository: value, reason: error.reason, busy: false, failed: false });
      else if (sessionExpired(error)) setState("expired");
      else setProblem(TEXTS.addFailed);
    } finally {
      setAdding(false);
    }
  }

  async function confirm() {
    if (!warning) return;
    setWarning({ ...warning, busy: true, failed: false });
    try {
      chosen(await chooseRepository(warning.repository, true));
    } catch (error) {
      if (sessionExpired(error)) {
        setWarning(null);
        setState("expired");
      } else setWarning({ ...warning, busy: false, failed: true });
    }
  }

  function cancel() {
    setWarning(null);
    requestAnimationFrame(() => field.current?.focus());
  }

  async function remove(repository: string) {
    setRemoveProblem(undefined);
    try {
      await removeRepository(repository);
      round.current += 1;
      setRepositories((current) => current.filter((item) => item.repository !== repository));
      setAnnouncement(TEXTS.removed(repository));
      // A linha saiu junto com o botão: o foco volta ao campo.
      requestAnimationFrame(() => field.current?.focus());
    } catch (error) {
      if (sessionExpired(error)) setState("expired");
      else setRemoveProblem(TEXTS.removeFailed(repository));
    }
  }

  const stillChosen = (permission: ExternalWritePermissionDto) =>
    permission.freeLine && repositories.some((item) => item.repository === permission.target);

  async function revoke(permission: ExternalWritePermissionDto) {
    const { action, target } = permission;
    setPermissionProblem(undefined);
    try {
      await removeExternalPermission(permission);
      round.current += 1;
      // Pela chave, e não pelo objeto: uma releitura no meio da remoção traz a mesma linha em outro.
      setPermissions((current) => current.filter((item) => permissionKey(item) !== permissionKey(permission)));
      setAnnouncement(stillChosen(permission) ? TEXTS.permissionRemovedStillChosen(action, target) : TEXTS.permissionRemoved(action, target));
      requestAnimationFrame(() => field.current?.focus());
    } catch (error) {
      if (sessionExpired(error)) setState("expired");
      else setPermissionProblem(TEXTS.removePermissionFailed(action, target));
    }
  }

  const frame = { leadLabel: "Resumo dos repositórios", bodyLabel: "Repositórios do agente" };
  const lead = (
    <div className={styles.headBlock}>
      <DetailNav label="Navegação dos repositórios" back={<BackLink href={`/${userId}`} label="Voltar" />} title="Configurações" />
      <DetailHeading eyebrow={TEXTS.eyebrow}>{TEXTS.title}</DetailHeading>
      <p className={styles.intro}>{TEXTS.intro}</p>
      <p role="status" className={styles.srOnly}>{announcement}</p>
    </div>
  );

  const unavailable = readOnly ? (
    <DetailMessage>{TEXTS.visitor}</DetailMessage>
  ) : state === "loading" ? (
    <DetailMessage>{TEXTS.loading}</DetailMessage>
  ) : state === "expired" ? (
    <>
      <DetailMessage alert>{TEXTS.sessionExpired}</DetailMessage>
      <Link href="/" className={styles.action}>{TEXTS.signInAgain}</Link>
    </>
  ) : state === "error" ? (
    <>
      <DetailMessage alert>{TEXTS.listFailure}</DetailMessage>
      <button type="button" className={styles.action} onClick={() => { setState("loading"); void load(); }}>{TEXTS.retry}</button>
    </>
  ) : null;

  if (unavailable) return <DetailFrame {...frame} lead={lead}>{unavailable}</DetailFrame>;

  return (
    <DetailFrame {...frame} lead={lead}>
      {listError ? <p className={styles.notice} role="alert">{TEXTS.listFailure}</p> : null}
      <div className={styles.advice}>
        <p>{TEXTS.advice}</p>
        <Link href={modelSettingsHref(userId)} className={styles.action}>{TEXTS.openProviders}</Link>
      </div>
      <form className={styles.form} noValidate onSubmit={(event) => void submit(event)}>
        <label className={styles.label} htmlFor={fieldId}>{TEXTS.field}</label>
        <div className={styles.fields}>
          <div className={styles.underlineSearch}>
            <GitBranch aria-hidden />
            <input
              ref={field}
              id={fieldId}
              value={draft}
              placeholder={TEXTS.placeholder}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              aria-invalid={problem ? true : undefined}
              aria-describedby={problem ? `${fieldId}-problem` : undefined}
              onChange={(event) => { setDraft(event.target.value); setProblem(undefined); }}
            />
          </div>
          <button type="submit" className={styles.action} data-primary disabled={adding || !draft.trim()}>{adding ? TEXTS.adding : TEXTS.add}</button>
        </div>
        {problem ? <p id={`${fieldId}-problem`} className={styles.problem} role="alert">{problem}</p> : null}
      </form>
      <DetailSection title={TEXTS.listTitle} count={repositories.length} labelId="repositorios-escolhidos">
        {removeProblem ? <p className={styles.notice} role="alert">{removeProblem}</p> : null}
        {repositories.length === 0 ? <p className={styles.empty}>{TEXTS.empty}</p> : (
          <ul className={styles.list}>
            {repositories.map((item) => (
              <li key={item.repository} className={styles.row}>
                <div className={styles.text}>
                  <span className={styles.name}>{item.repository}</span>
                  {item.public === false ? null : <span className={styles.fact} data-alert={item.public || undefined}>{item.public ? TEXTS.publicRow : TEXTS.unknownRow}</span>}
                </div>
                <button type="button" className={styles.action} data-danger aria-label={TEXTS.removeLabel(item.repository)} onClick={() => void remove(item.repository)}>
                  {TEXTS.remove}
                </button>
              </li>
            ))}
          </ul>
        )}
      </DetailSection>
      <DetailSection title={TEXTS.permissionsTitle} count={permissions.length} labelId="sempre-permitidas">
        {permissionProblem ? <p className={styles.notice} role="alert">{permissionProblem}</p> : null}
        {permissions.length === 0 ? <p className={styles.empty}>{TEXTS.permissionsEmpty}</p> : (
          <>
            <p className={styles.fact}>{TEXTS.permissionsIntro}</p>
            <ul className={styles.list}>
              {permissions.map((item) => (
                <li key={permissionKey(item)} className={styles.row}>
                  <div className={styles.text}>
                    <span className={styles.name}>{item.action}</span>
                    <span className={styles.fact}>{item.target} · {TEXTS.since(day(item.createdAt))}</span>
                    {item.public === false ? null : <span className={styles.fact} data-alert={item.public || undefined}>{item.public ? TEXTS.publicPermission : TEXTS.unknownRow}</span>}
                    {stillChosen(item) ? <span className={styles.fact}>{TEXTS.stillChosen}</span> : null}
                  </div>
                  <button type="button" className={styles.action} data-danger aria-label={TEXTS.removePermissionLabel(item.action, item.target)} onClick={() => void revoke(item)}>
                    {TEXTS.remove}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </DetailSection>
      {warning ? (
        <ConfirmRemoveDialog
          texts={{
            title: TEXTS.confirmTitle(warning.repository),
            note: warning.reason === "public" ? TEXTS.publicWarning : TEXTS.unknownWarning,
            confirm: TEXTS.confirm,
            busy: TEXTS.adding,
            failed: TEXTS.addFailed,
            cancel: TEXTS.cancel,
          }}
          busy={warning.busy}
          failed={warning.failed}
          onConfirm={() => void confirm()}
          onCancel={cancel}
        />
      ) : null}
    </DetailFrame>
  );
}
