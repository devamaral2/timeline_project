"use client";

import type { ProviderDto } from "@repo/contracts/providers";
import { ExternalLink } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { DetailMessage } from "@/components/detail/detail-parts";
import { KeyForm } from "@/components/providers/key-form";
import { listVaultKeys, saveVaultKey } from "@/lib/api/vault";
import { COMPOSIO_KEY_TEXTS as TEXTS, COMPOSIO_KEY_URL } from "@/lib/connections/key-texts";
import { pendingCheck, serviceList, toolProviders, wayStatus } from "@/lib/providers/services";
import { PROVIDERS_TEXTS } from "@/lib/providers/texts";
import { useReadOnly } from "@/lib/session/read-only-store";
import { saveFailure } from "@/lib/vault/save-failure";
import styles from "./connections.module.css";

const COMPOSIO = "composio";
/** De quanto em quanto se pergunta se o Composio aceitou a chave. */
const POLL_MS = 1000;

/**
 * No lugar da tela, sem chave do Composio em uso: o campo para colá-la (ADR 0094). A chave é a mesma do vault que Provedores mostra.
 * Aceita, `onReady` lê as contas e o catálogo; recusada, o campo diz e espera outra.
 */
export function ComposioKeySetup({ onReady }: { onReady: () => void }) {
  const readOnly = useReadOnly();
  const [provider, setProvider] = useState<ProviderDto | null>(null);
  const [canSave, setCanSave] = useState(true);
  const [failed, setFailed] = useState(false);
  const roundRef = useRef(0);

  const load = useCallback(async () => {
    const round = ++roundRef.current;
    try {
      const vault = await listVaultKeys();
      if (round !== roundRef.current) return;
      setCanSave(vault.ready);
      setProvider(toolProviders(vault.keys).find((entry) => entry.id === COMPOSIO) ?? null);
      setFailed(false);
    } catch {
      if (round === roundRef.current) setFailed(true);
    }
  }, []);

  useEffect(() => {
    if (!readOnly) void load();
    return () => {
      roundRef.current += 1;
    };
  }, [load, readOnly]);

  const checking = provider !== null && pendingCheck([provider]);
  useEffect(() => {
    if (!checking) return;
    const timer = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [checking, load]);

  const accepted = provider?.connected === true;
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  useEffect(() => {
    if (accepted) onReadyRef.current();
  }, [accepted]);

  async function save(value: string): Promise<string | undefined> {
    try {
      const entry = await saveVaultKey(COMPOSIO, value);
      // O que acabou de ser gravado vale mais que uma releitura começada antes.
      roundRef.current += 1;
      setProvider(toolProviders([entry])[0] ?? null);
      return undefined;
    } catch (error) {
      return saveFailure(error);
    }
  }

  if (readOnly) return <DetailMessage>{TEXTS.missingReadOnly}</DetailMessage>;
  const service = provider ? serviceList([provider], [])[0] : undefined;
  // A chave que valia e foi recusada: o campo só fala da chave nova, então a tela diz por que pede outra.
  const refused = provider?.current?.status === "rejected" && !provider.candidate;
  return (
    <div className={styles.keySetup}>
      <DetailMessage>{TEXTS.missing}</DetailMessage>
      {provider && refused ? <DetailMessage alert>{wayStatus("key", provider, true).text}</DetailMessage> : null}
      {canSave ? null : <DetailMessage alert>{PROVIDERS_TEXTS.notReady}</DetailMessage>}
      {provider && service ? (
        <KeyForm service={service} way="key" provider={provider} sent canSave={canSave} onSave={save} />
      ) : failed ? (
        <>
          <DetailMessage alert>{TEXTS.loadFailed}</DetailMessage>
          <button type="button" className={styles.action} onClick={() => void load()}>{TEXTS.retry}</button>
        </>
      ) : null}
      <a className={styles.action} href={COMPOSIO_KEY_URL} target="_blank" rel="noreferrer">
        {TEXTS.getKey}
        <ExternalLink aria-hidden />
      </a>
    </div>
  );
}
