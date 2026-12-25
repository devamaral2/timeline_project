"use client";

import type { VaultEntryDto } from "@repo/contracts/vault";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { BackLink, DetailFrame, DetailHeading, DetailMessage, DetailNav, DetailSection } from "@/components/detail/detail-parts";
import { modelSettingsHref } from "@/lib/agent-chat/model-settings";
import { ApiError } from "@/lib/api/authed-fetch";
import { listProviders } from "@/lib/api/providers";
import { listVaultKeys } from "@/lib/api/vault";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { useReadOnly } from "@/lib/session/read-only-store";
import { type SavedKey, savedKeys, vaultEntryPending, vaultStatusAnnouncements, vaultStatusLabel, vaultStatusTone } from "@/lib/vault/labels";
import { VAULT_TEXTS as TEXTS } from "@/lib/vault/texts";
import styles from "./vault.module.css";

type LoadState = "loading" | "ready" | "error" | "expired";

/** De quanto em quanto tempo a tela pergunta pela conferencia enquanto alguma chave esta "conferindo". */
export const VAULT_POLL_INTERVAL_MS = 1000;

const sessionExpired = (error: unknown) => error instanceof ApiError && error.status === 401;

/**
 * "Vault" (Configurações > Vault): a consulta das chaves que a pessoa salvou, dos modelos e das ferramentas. Uma chave nunca volta à
 * tela: só o serviço, os 4 últimos caracteres e a situação. Salvar, trocar e remover é em Provedores.
 */
export function VaultScreen({ userId }: { userId: string }) {
  const readOnly = useReadOnly();
  const [state, setState] = useState<LoadState>("loading");
  const [keys, setKeys] = useState<SavedKey[]>([]);
  const [listError, setListError] = useState(false);
  /** O que o leitor de tela anuncia (conferida, recusada). */
  const [announcement, setAnnouncement] = useState("");
  const round = useRef(0);
  const shown = useRef<SavedKey[] | null>(null);

  const load = useCallback(async () => {
    const mine = ++round.current;
    try {
      const [vault, catalog] = await Promise.all([listVaultKeys(), listProviders()]);
      if (mine !== round.current) return;
      const next = savedKeys(vault.keys, catalog.providers);
      const changes = shown.current ? vaultStatusAnnouncements(shown.current, next) : [];
      shown.current = next;
      setKeys(next);
      setListError(false);
      setState("ready");
      if (changes.length > 0) setAnnouncement(changes.join(" "));
    } catch (error) {
      if (mine !== round.current) return;
      if (sessionExpired(error)) return setState("expired");
      setListError(true);
      // Uma falha na releitura silenciosa mantém a lista já à vista e só avisa.
      setState((current) => (current === "ready" ? current : "error"));
    }
  }, []);

  useEffect(() => {
    if (!readOnly) void load();
  }, [load, readOnly]);

  usePullRefresh(load, !readOnly);

  const pending = state === "ready" && keys.some(vaultEntryPending);
  useEffect(() => {
    if (readOnly || !pending) return;
    const timer = window.setInterval(() => void load(), VAULT_POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [load, pending, readOnly]);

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

  return (
    <DetailFrame {...frame} lead={lead}>
      {listError ? <p className={styles.notice} role="alert">{TEXTS.listFailure}</p> : null}
      <DetailSection title={TEXTS.keysTitle} count={keys.length} labelId="vault-chaves">
        {keys.length === 0 ? <p className={styles.empty}>{TEXTS.empty}</p> : (
          <ul className={styles.list}>{keys.map((key) => <SavedKeyRow key={key.name} entry={key} />)}</ul>
        )}
      </DetailSection>
      <Link href={modelSettingsHref(userId)} className={styles.action}>{TEXTS.openProviders}</Link>
    </DetailFrame>
  );
}

function SavedKeyRow({ entry }: { entry: SavedKey }) {
  const { current, candidate } = entry;
  return (
    <li className={styles.row} data-service={entry.name}>
      <div className={styles.text}>
        <span className={styles.titleLine}>
          <span className={styles.name}>{entry.label}</span>
          {current ? <span className={styles.alias}>{current.lastFour ? TEXTS.lastFour(current.lastFour) : TEXTS.lastFourHidden}</span> : null}
        </span>
        {current ? (
          <span className={styles.facts}>
            <span className={styles.status} data-tone={vaultStatusTone(current.status, current.checkFailed)}>{TEXTS.currentLine(vaultStatusLabel(current))}</span>
            {current.status === "rejected" ? <span>{TEXTS.currentRejected}</span> : null}
            {current.status === "checking" && current.checkFailed ? <span>{TEXTS.checkFailed}</span> : null}
          </span>
        ) : null}
        {candidate ? (
          <span className={styles.facts}>
            <span className={styles.status} data-tone={vaultStatusTone(candidate.status, candidate.checkFailed)}>
              {TEXTS.candidateLine(candidate.lastFour ? TEXTS.lastFour(candidate.lastFour) : null, vaultStatusLabel(candidate))}
            </span>
            {candidate.status === "checking" && !candidate.checkFailed && current ? <span>{TEXTS.swapKeepingPrevious}</span> : null}
            {candidate.status === "rejected" ? <span>{current ? TEXTS.candidateRejectedKeepingPrevious : TEXTS.candidateRejected}</span> : null}
            {candidate.status === "checking" && candidate.checkFailed ? <span>{current ? TEXTS.checkFailedKeepingPrevious : TEXTS.checkFailed}</span> : null}
          </span>
        ) : null}
      </div>
    </li>
  );
}
