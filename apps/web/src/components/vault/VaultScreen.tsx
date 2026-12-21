"use client";

import { VAULT_KEY_MAX_LENGTH, VAULT_KEY_MIN_LENGTH, type VaultEntryDto, type VaultKeyName } from "@repo/contracts/vault";
import Link from "next/link";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { BackLink, DetailFrame, DetailHeading, DetailMessage, DetailNav, DetailSection } from "@/components/detail/detail-parts";
import { ApiError } from "@/lib/api/authed-fetch";
import { ApiRequestError } from "@/lib/api/client-request";
import { deleteVaultKey, listVaultKeys, saveVaultKey, VaultNotReadyError, VaultRateLimitError } from "@/lib/api/vault";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { useReadOnly } from "@/lib/session/read-only-store";
import {
  vaultEntryPending,
  vaultServiceLabel,
  vaultStatusAnnouncements,
  vaultStatusLabel,
  vaultStatusTone,
  vaultWaitLabel,
} from "@/lib/vault/labels";
import { VAULT_TEXTS as TEXTS } from "@/lib/vault/texts";
import styles from "./vault.module.css";

type LoadState = "loading" | "ready" | "error" | "expired";

interface Busy {
  kind: "save" | "delete";
  name: VaultKeyName;
}

/** De quanto em quanto tempo a tela pergunta pela conferencia enquanto alguma chave esta "conferindo". */
export const VAULT_POLL_INTERVAL_MS = 1000;

const sessionExpired = (error: unknown) => error instanceof ApiError && error.status === 401;

/**
 * "Vault" (Configurações > Vault): a pessoa guarda as próprias chaves de IA e de serviços. Depois de salva, a chave
 * nunca volta à tela: só o serviço, os 4 últimos caracteres e a situação. O valor digitado vive só no estado do campo
 * (nunca no endereço, no armazenamento do navegador ou em log) e é limpo depois do envio.
 */
export function VaultScreen({ userId }: { userId: string }) {
  const readOnly = useReadOnly();
  const [state, setState] = useState<LoadState>("loading");
  const [ready, setReady] = useState(true);
  const [entries, setEntries] = useState<VaultEntryDto[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [formErrors, setFormErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState<Busy | null>(null);
  const [confirming, setConfirming] = useState<VaultKeyName | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  /** O que o leitor de tela anuncia (salva, conferida, recusada, apagada). */
  const [announcement, setAnnouncement] = useState("");

  const roundRef = useRef(0);
  const loadedRef = useRef(false);
  const entriesRef = useRef<VaultEntryDto[]>([]);
  const busyRef = useRef(false);
  const cancelledRef = useRef<VaultKeyName | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const nameRefs = useRef(new Map<VaultKeyName, HTMLInputElement>());
  const deleteButtons = useRef(new Map<VaultKeyName, HTMLButtonElement>());

  const load = useCallback(async () => {
    const round = ++roundRef.current;
    try {
      const result = await listVaultKeys();
      if (round !== roundRef.current) return;
      const previous = entriesRef.current;
      const changes = loadedRef.current ? vaultStatusAnnouncements(previous, result.keys) : [];
      loadedRef.current = true;
      entriesRef.current = result.keys;
      setEntries(result.keys);
      setReady(result.ready);
      setListError(null);
      setState("ready");
      if (changes.length > 0) setAnnouncement(changes.join(" "));
    } catch (error) {
      if (round !== roundRef.current) return;
      if (sessionExpired(error)) return setState("expired");
      setListError(TEXTS.listFailure);
      // Uma falha na releitura silenciosa mantém a lista já à vista e só avisa.
      setState((current) => (current === "ready" ? current : "error"));
    }
  }, []);

  useEffect(() => {
    if (!readOnly) void load();
  }, [load, readOnly]);

  usePullRefresh(load, !readOnly);

  // Sair da pagina (inclusive para o cache de voltar do navegador) apaga o que foi digitado sem enviar.
  useEffect(() => {
    const forget = () => flushSync(() => setDrafts({}));
    window.addEventListener("pagehide", forget);
    return () => {
      window.removeEventListener("pagehide", forget);
      setDrafts({});
    };
  }, []);

  // Abrir a confirmação leva o foco a Cancelar; cancelar o devolve ao botão de apagar do serviço.
  useEffect(() => {
    if (confirming) {
      cancelRef.current?.focus();
      return;
    }
    const cancelled = cancelledRef.current;
    cancelledRef.current = null;
    if (cancelled) deleteButtons.current.get(cancelled)?.focus();
  }, [confirming]);

  const pending = state === "ready" && ready && entries.some(vaultEntryPending);
  useEffect(() => {
    if (readOnly || !pending) return;
    const timer = window.setInterval(() => void load(), VAULT_POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [load, pending, readOnly]);

  function setFormError(name: VaultKeyName, message: string | undefined): void {
    setFormErrors((current) => ({ ...current, [name]: message }));
  }

  async function save(name: VaultKeyName, event: FormEvent) {
    event.preventDefault();
    if (busyRef.current || !ready) return;
    const service = vaultServiceLabel(name);
    const value = (drafts[name] ?? "").trim();
    if (!value) {
      setFormError(name, TEXTS.keyRequired(service));
      nameRefs.current.get(name)?.focus();
      return;
    }
    if (value.length < VAULT_KEY_MIN_LENGTH || value.length > VAULT_KEY_MAX_LENGTH) {
      setFormError(name, TEXTS.invalidKey);
      nameRefs.current.get(name)?.focus();
      return;
    }
    busyRef.current = true;
    setBusy({ kind: "save", name });
    setFormError(name, undefined);
    setAnnouncement("");
    try {
      const entry = await saveVaultKey(name, value);
      const next = entriesRef.current.map((item) => (item.name === name ? entry : item));
      entriesRef.current = next;
      setEntries(next);
      setDrafts((current) => ({ ...current, [name]: "" }));
      setAnnouncement(TEXTS.savedAnnouncement(service, entry.current !== null));
    } catch (error) {
      if (sessionExpired(error)) setState("expired");
      else if (error instanceof VaultRateLimitError) setFormError(name, TEXTS.rateLimited(vaultWaitLabel(error.retryAfterSeconds)));
      else if (error instanceof VaultNotReadyError) {
        setReady(false);
        setFormError(name, TEXTS.notReadySave);
      } else if (error instanceof ApiRequestError && error.kind === "invalid_input") setFormError(name, TEXTS.invalidKey);
      else setFormError(name, TEXTS.saveFailure);
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  async function remove(name: VaultKeyName) {
    if (busyRef.current) return;
    const service = vaultServiceLabel(name);
    busyRef.current = true;
    setBusy({ kind: "delete", name });
    setDeleteError(null);
    setAnnouncement("");
    try {
      await deleteVaultKey(name);
      const next = entriesRef.current.map((item) =>
        item.name === name ? { ...item, current: null, candidate: null } : item,
      );
      entriesRef.current = next;
      setEntries(next);
      setDrafts((current) => ({ ...current, [name]: "" }));
      setFormError(name, undefined);
      setConfirming(null);
      setAnnouncement(TEXTS.deleted(service));
      listRef.current?.focus();
    } catch (error) {
      if (sessionExpired(error)) setState("expired");
      else setDeleteError(TEXTS.deleteFailure);
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  function askDelete(name: VaultKeyName) {
    setDeleteError(null);
    setConfirming(name);
  }

  function cancelDelete(name: VaultKeyName) {
    cancelledRef.current = name;
    setDeleteError(null);
    setConfirming(null);
  }

  const frame = { leadLabel: "Resumo do vault", bodyLabel: "Chaves guardadas" };
  const lead = (
    <div className={styles.headBlock}>
      <DetailNav label="Navegação do vault" back={<BackLink href={`/${userId}`} label="Voltar" />} title="Configurações" />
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

  const hasAnyStored = entries.some((entry) => entry.current !== null || entry.candidate !== null);

  return (
    <DetailFrame {...frame} lead={lead}>
      {listError ? <p className={styles.notice} role="alert">{listError}</p> : null}
      {!ready ? <p className={styles.warning} role="alert">{TEXTS.notReady}</p> : null}

      <div ref={listRef} tabIndex={-1} className={styles.anchor}>
        <DetailSection title={TEXTS.servicesTitle} count={entries.length} labelId="vault-servicos">
          {!hasAnyStored ? <p className={styles.empty}>{TEXTS.empty}</p> : null}
          {entries.length > 0 ? (
            <ul className={styles.list}>
              {entries.map((entry) => {
                const service = vaultServiceLabel(entry.name);
                const hasKey = entry.current !== null || entry.candidate !== null;
                const inputId = `vault-chave-${entry.name}`;
                return (
                  <li key={entry.name} className={styles.row} data-service={entry.name}>
                    <div className={styles.text}>
                      <span className={styles.titleLine}>
                        <span className={styles.name}>{service}</span>
                        {entry.current ? (
                          <span className={styles.alias}>
                            {entry.current.lastFour ? TEXTS.lastFour(entry.current.lastFour) : TEXTS.lastFourHidden}
                          </span>
                        ) : null}
                      </span>

                      {entry.current ? (
                        <span className={styles.facts}>
                          <span className={styles.status} data-tone={vaultStatusTone(entry.current.status, entry.current.checkFailed)}>
                            {TEXTS.currentLine(vaultStatusLabel(entry.current))}
                          </span>
                          {entry.current.status === "rejected" ? <span>{TEXTS.currentRejected}</span> : null}
                          {entry.current.status === "checking" && entry.current.checkFailed ? <span>{TEXTS.checkFailed}</span> : null}
                        </span>
                      ) : null}

                      {entry.candidate ? (
                        <span className={styles.facts}>
                          <span className={styles.status} data-tone={vaultStatusTone(entry.candidate.status, entry.candidate.checkFailed)}>
                            {TEXTS.candidateLine(
                              entry.candidate.lastFour ? TEXTS.lastFour(entry.candidate.lastFour) : null,
                              vaultStatusLabel(entry.candidate),
                            )}
                          </span>
                          {entry.candidate.status === "checking" && !entry.candidate.checkFailed && entry.current ? (
                            <span>{TEXTS.swapKeepingPrevious}</span>
                          ) : null}
                          {entry.candidate.status === "rejected" ? (
                            <span>{entry.current ? TEXTS.candidateRejectedKeepingPrevious : TEXTS.candidateRejected}</span>
                          ) : null}
                          {entry.candidate.status === "checking" && entry.candidate.checkFailed ? (
                            <span>{entry.current ? TEXTS.checkFailedKeepingPrevious : TEXTS.checkFailed}</span>
                          ) : null}
                        </span>
                      ) : null}

                      {!hasKey && hasAnyStored ? (
                        <span className={styles.facts}>
                          <span>{TEXTS.noKeySaved}</span>
                        </span>
                      ) : null}
                    </div>

                    <form
                      className={styles.form}
                      aria-label={TEXTS.formLabel(service)}
                      noValidate
                      onSubmit={(event) => void save(entry.name, event)}
                    >
                      <label className={styles.field} htmlFor={inputId}>
                        <span>{TEXTS.keyField(service)}</span>
                        <input
                          id={inputId}
                          ref={(node) => {
                            if (node) nameRefs.current.set(entry.name, node);
                            else nameRefs.current.delete(entry.name);
                          }}
                          type="password"
                          value={drafts[entry.name] ?? ""}
                          placeholder={ready ? TEXTS.keyPlaceholder : undefined}
                          autoComplete="off"
                          spellCheck={false}
                          maxLength={VAULT_KEY_MAX_LENGTH}
                          disabled={!ready || busy !== null}
                          onChange={(event) => {
                            const value = event.target.value;
                            setDrafts((current) => ({ ...current, [entry.name]: value }));
                            if (formErrors[entry.name]) setFormError(entry.name, undefined);
                          }}
                        />
                      </label>
                      {formErrors[entry.name] ? <p className={styles.notice} role="alert">{formErrors[entry.name]}</p> : null}
                      <div className={styles.buttons}>
                        <button
                          type="submit"
                          className={styles.action}
                          data-primary
                          disabled={!ready || busy !== null}
                          aria-label={TEXTS.saveLabel(service, entry.current !== null)}
                        >
                          {busy?.kind === "save" && busy.name === entry.name
                            ? TEXTS.saving
                            : entry.current
                              ? TEXTS.replace
                              : TEXTS.save}
                        </button>
                        {hasKey && confirming !== entry.name ? (
                          <button
                            ref={(node) => {
                              if (node) deleteButtons.current.set(entry.name, node);
                              else deleteButtons.current.delete(entry.name);
                            }}
                            type="button"
                            className={styles.action}
                            data-danger
                            disabled={busy !== null}
                            aria-label={TEXTS.deleteLabel(service)}
                            onClick={() => askDelete(entry.name)}
                          >
                            {TEXTS.delete}
                          </button>
                        ) : null}
                      </div>
                    </form>

                    {confirming === entry.name ? (
                      <div className={styles.confirm}>
                        <p id={`apagar-vault-${entry.name}`}>{TEXTS.deleteConfirmation(service)}</p>
                        {deleteError ? <p className={styles.notice} role="alert">{deleteError}</p> : null}
                        <div className={styles.buttons}>
                          <button
                            type="button"
                            className={styles.action}
                            data-danger
                            data-confirming="true"
                            disabled={busy !== null}
                            aria-describedby={`apagar-vault-${entry.name}`}
                            onClick={() => void remove(entry.name)}
                          >
                            {busy?.kind === "delete" && busy.name === entry.name ? TEXTS.deleting : TEXTS.deleteNow}
                          </button>
                          <button
                            ref={cancelRef}
                            type="button"
                            className={styles.action}
                            aria-describedby={`apagar-vault-${entry.name}`}
                            onClick={() => cancelDelete(entry.name)}
                          >
                            {TEXTS.cancel}
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : null}
        </DetailSection>
      </div>
    </DetailFrame>
  );
}
