"use client";

import { ExternalLink } from "lucide-react";
import { useEffect, useRef } from "react";
import { DetailMessage } from "@/components/detail/detail-parts";
import { KeyForm } from "@/components/providers/key-form";
import { COMPOSIO_KEY_TEXTS as TEXTS, COMPOSIO_KEY_URL } from "@/lib/connections/key-texts";
import { serviceList, wayStatus } from "@/lib/providers/services";
import { PROVIDERS_TEXTS } from "@/lib/providers/texts";
import { useReadOnly } from "@/lib/session/read-only-store";
import styles from "./connections.module.css";
import { useComposioKey } from "./use-composio-key";

/**
 * No lugar da tela, sem chave do Composio em uso: o campo para colá-la (ADR 0094). Aceita, `onReady` lê as contas e o catálogo;
 * recusada, o campo diz e espera outra.
 */
export function ComposioKeySetup({ onReady }: { onReady: () => void }) {
  const readOnly = useReadOnly();
  const { provider, canSave, failed, load, save } = useComposioKey(!readOnly);

  const accepted = provider?.connected === true;
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  useEffect(() => {
    if (accepted) onReadyRef.current();
  }, [accepted]);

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
