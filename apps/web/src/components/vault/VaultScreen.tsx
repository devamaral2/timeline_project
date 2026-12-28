"use client";

import { KeyRound } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { BackLink, DetailFrame, DetailHeading, DetailMessage, DetailNav, DetailSection } from "@/components/detail/detail-parts";
import { BrandMark, providerMark } from "@/components/marks/brand-mark";
import { RemoveKeyDialog } from "@/components/providers/remove-key-dialog";
import { modelSettingsHref } from "@/lib/agent-chat/model-settings";
import { loadModelOptions } from "@/lib/agent-chat/model-selection-store";
import { ApiError } from "@/lib/api/authed-fetch";
import { listCustomProviders } from "@/lib/api/custom-providers";
import { listProviders } from "@/lib/api/providers";
import { deleteVaultKey, listVaultKeys } from "@/lib/api/vault";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { keyOwner } from "@/lib/providers/services";
import { PROVIDERS_TEXTS } from "@/lib/providers/texts";
import { useReadOnly } from "@/lib/session/read-only-store";
import { type SavedKey, savedKeys, vaultEntryPending, vaultKeyPlace, vaultStatusAnnouncements, vaultStatusLabel, vaultStatusTone } from "@/lib/vault/labels";
import { VAULT_TEXTS as TEXTS } from "@/lib/vault/texts";
import styles from "./vault.module.css";

interface Removal {
  name: string;
  of: string;
  busy: boolean;
  failed: boolean;
}

type LoadState = "loading" | "ready" | "error" | "expired";

/** De quanto em quanto tempo a tela pergunta pela conferencia enquanto alguma chave esta "conferindo". */
export const VAULT_POLL_INTERVAL_MS = 1000;

const sessionExpired = (error: unknown) => error instanceof ApiError && error.status === 401;

/**
 * "Vault" (Configurações > Vault): as chaves que a pessoa salvou, dos modelos e das ferramentas, com "Remover" em cada uma. Uma chave
 * nunca volta à tela: só o serviço, os 4 últimos caracteres e a situação. Salvar e trocar é em Provedores; a do Composio e as dos outros provedores, em Conexões.
 */
export function VaultScreen({ userId }: { userId: string }) {
  const readOnly = useReadOnly();
  const [state, setState] = useState<LoadState>("loading");
  const [keys, setKeys] = useState<SavedKey[]>([]);
  const [listError, setListError] = useState(false);
  /** O que o leitor de tela anuncia (conferida, recusada). */
  const [announcement, setAnnouncement] = useState("");
  const [removal, setRemoval] = useState<Removal | null>(null);
  const round = useRef(0);
  const shown = useRef<SavedKey[] | null>(null);

  const load = useCallback(async () => {
    const mine = ++round.current;
    try {
      const [vault, catalog, custom] = await Promise.all([listVaultKeys(), listProviders(), listCustomProviders()]);
      if (mine !== round.current) return;
      const next = savedKeys(vault.keys, [...catalog.providers, ...custom.providers]);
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

  async function remove() {
    if (!removal) return;
    const { name, of } = removal;
    setRemoval({ ...removal, busy: true, failed: false });
    try {
      await deleteVaultKey(name);
      // O que acabou de sair vale mais que uma releitura começada antes.
      round.current += 1;
      shown.current = shown.current?.filter((entry) => entry.name !== name) ?? null;
      setKeys((current) => current.filter((entry) => entry.name !== name));
      setRemoval(null);
      setAnnouncement(PROVIDERS_TEXTS.removed(of));
      // A linha saiu junto com o botão: o foco vai para o começo da lista.
      requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-vault-keys]")?.focus());
      // Sem a chave, o que o chat oferece pode ser outro.
      void loadModelOptions(true).catch(() => undefined);
      void load();
    } catch (error) {
      if (sessionExpired(error)) {
        setRemoval(null);
        setState("expired");
      } else setRemoval({ name, of, busy: false, failed: true });
    }
  }

  function cancelRemoval() {
    const name = removal?.name;
    setRemoval(null);
    if (name) requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-remove="${CSS.escape(name)}"]`)?.focus());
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

  return (
    <DetailFrame {...frame} lead={lead}>
      {listError ? <p className={styles.notice} role="alert">{TEXTS.listFailure}</p> : null}
      <DetailSection title={TEXTS.keysTitle} count={keys.length} labelId="vault-chaves">
        <div data-vault-keys tabIndex={-1} className={styles.keys}>
          {keys.length === 0 ? <p className={styles.empty}>{TEXTS.empty}</p> : (
            <ul className={styles.list}>
              {keys.map((key) => (
                <SavedKeyRow
                  key={key.name}
                  entry={key}
                  onRemove={() => setRemoval({ name: key.name, of: keyOwner(key.name, key.label), busy: false, failed: false })}
                />
              ))}
            </ul>
          )}
        </div>
      </DetailSection>
      <div className={styles.links}>
        <Link href={modelSettingsHref(userId)} className={styles.action}>{TEXTS.openProviders}</Link>
        <Link href={`/${userId}/conexoes`} className={styles.action}>{TEXTS.openConnections}</Link>
      </div>
      {removal ? <RemoveKeyDialog of={removal.of} busy={removal.busy} failed={removal.failed} onConfirm={() => void remove()} onCancel={cancelRemoval} /> : null}
    </DetailFrame>
  );
}

function SavedKeyRow({ entry, onRemove }: { entry: SavedKey; onRemove: () => void }) {
  const { current, candidate } = entry;
  const place = vaultKeyPlace(entry.name);
  const mark = providerMark(entry.name);
  return (
    <li className={styles.row} data-service={entry.name}>
      <span className={styles.mark}>{mark === "mais" ? <KeyRound aria-hidden /> : <BrandMark mark={mark} size={20} />}</span>
      <div className={styles.text}>
        <span className={styles.titleLine}>
          <span className={styles.name}>{entry.label}</span>
          {current ? <span className={styles.alias}>{current.lastFour ? TEXTS.lastFour(current.lastFour) : TEXTS.lastFourHidden}</span> : null}
        </span>
        {current ? (
          <span className={styles.facts}>
            <span className={styles.status} data-tone={vaultStatusTone(current.status, current.checkFailed)}>{TEXTS.currentLine(vaultStatusLabel(current))}</span>
            {current.status === "rejected" ? <span>{TEXTS.currentRejected(place)}</span> : null}
            {current.status === "checking" && current.checkFailed ? <span>{TEXTS.checkFailed(place)}</span> : null}
          </span>
        ) : null}
        {candidate ? (
          <span className={styles.facts}>
            <span className={styles.status} data-tone={vaultStatusTone(candidate.status, candidate.checkFailed)}>
              {TEXTS.candidateLine(candidate.lastFour ? TEXTS.lastFour(candidate.lastFour) : null, vaultStatusLabel(candidate))}
            </span>
            {candidate.status === "checking" && !candidate.checkFailed && current ? <span>{TEXTS.swapKeepingPrevious}</span> : null}
            {candidate.status === "rejected" ? <span>{current ? TEXTS.candidateRejectedKeepingPrevious : TEXTS.candidateRejected(place)}</span> : null}
            {candidate.status === "checking" && candidate.checkFailed ? <span>{current ? TEXTS.checkFailedKeepingPrevious(place) : TEXTS.checkFailed(place)}</span> : null}
          </span>
        ) : null}
      </div>
      <button type="button" className={styles.action} data-danger data-remove={entry.name} aria-label={PROVIDERS_TEXTS.removeLabel(keyOwner(entry.name, entry.label))} onClick={onRemove}>
        {PROVIDERS_TEXTS.remove}
      </button>
    </li>
  );
}
