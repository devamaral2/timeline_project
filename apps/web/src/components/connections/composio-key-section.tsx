"use client";

import { useEffect, useRef, useState } from "react";
import { DetailSection } from "@/components/detail/detail-parts";
import { BrandMark } from "@/components/marks/brand-mark";
import { KeyForm } from "@/components/providers/key-form";
import { RemoveKeyDialog } from "@/components/providers/remove-key-dialog";
import { COMPOSIO_KEY_TEXTS as TEXTS } from "@/lib/connections/key-texts";
import { serviceList, wayStatus } from "@/lib/providers/services";
import { PROVIDERS_TEXTS } from "@/lib/providers/texts";
import styles from "./connections.module.css";
import { useComposioKey } from "./use-composio-key";

/**
 * A chave do Composio em uso, na própria tela Conexões: o final dela, "Trocar" e "Remover" (ADR 0094). Trocada a chave, o projeto pode
 * ser outro: `onChanged` relê as contas e o catálogo. Removida, `onRemoved` volta a pedir uma chave.
 */
export function ComposioKeySection({ onChanged, onRemoved }: { onChanged: () => void; onRemoved: () => void }) {
  const { provider, canSave, failed, load, save, remove } = useComposioKey(true);
  const [swapping, setSwapping] = useState(false);
  const [sent, setSent] = useState(false);
  const [removal, setRemoval] = useState<{ busy: boolean; failed: boolean } | null>(null);
  const removeButton = useRef<HTMLButtonElement>(null);

  // A chave em uso mudou depois da primeira leitura: a nova foi aceita, ou a antiga passou a ser recusada.
  const current = provider?.current;
  const inUse = provider ? `${current?.status ?? ""}:${current?.savedAt ?? ""}` : null;
  const lastInUse = useRef<string | null>(null);
  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;
  useEffect(() => {
    if (inUse === null) return;
    const before = lastInUse.current;
    lastInUse.current = inUse;
    if (before === null || before === inUse) return;
    setSwapping(false);
    setSent(false);
    onChangedRef.current();
  }, [inUse]);

  async function confirmRemoval() {
    setRemoval({ busy: true, failed: false });
    try {
      await remove();
      onRemoved();
    } catch {
      setRemoval({ busy: false, failed: true });
    }
  }

  const service = provider ? serviceList([provider], [])[0] : undefined;
  const status = provider ? wayStatus("key", provider, true) : null;
  return (
    <DetailSection title={TEXTS.title} labelId="conexoes-chave">
      {provider && service && status ? (
        <div className={styles.keyBlock}>
          <div className={styles.keyRow}>
            <span className={styles.logo}><BrandMark mark="composio" size={20} /></span>
            <span className={styles.text}>
              <span className={styles.name}>{service.name}</span>
              <span className={styles.keyStatus} data-alert={status.alert || undefined} role="status">{status.text}</span>
            </span>
            <span className={styles.actions}>
              <button type="button" className={styles.action} aria-expanded={swapping} onClick={() => setSwapping((open) => !open)}>
                {swapping ? TEXTS.closeSwap : TEXTS.swap}
              </button>
              <button
                ref={removeButton}
                type="button"
                className={styles.action}
                data-danger
                aria-label={PROVIDERS_TEXTS.removeLabel(service.of)}
                onClick={() => setRemoval({ busy: false, failed: false })}
              >
                {PROVIDERS_TEXTS.remove}
              </button>
            </span>
          </div>
          {swapping ? (
            <KeyForm
              service={service}
              way="key"
              provider={provider}
              sent={sent}
              canSave={canSave}
              onSave={async (value) => {
                const problem = await save(value);
                if (!problem) setSent(true);
                return problem;
              }}
            />
          ) : null}
        </div>
      ) : failed ? (
        <div className={styles.keySetup}>
          <p className={styles.empty} role="alert">{TEXTS.loadFailed}</p>
          <button type="button" className={styles.action} onClick={() => void load()}>{TEXTS.retry}</button>
        </div>
      ) : <p className={styles.empty}>{PROVIDERS_TEXTS.loading}</p>}
      {removal && service ? (
        <RemoveKeyDialog
          of={service.of}
          busy={removal.busy}
          failed={removal.failed}
          onConfirm={() => void confirmRemoval()}
          onCancel={() => {
            setRemoval(null);
            requestAnimationFrame(() => removeButton.current?.focus());
          }}
        />
      ) : null}
    </DetailSection>
  );
}
