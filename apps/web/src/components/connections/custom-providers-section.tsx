"use client";

import { type CustomProviderDto, MAX_CUSTOM_PROVIDERS } from "@repo/contracts/custom-providers";
import { Plus } from "lucide-react";
import { useRef, useState } from "react";
import { DetailSection } from "@/components/detail/detail-parts";
import { ConfirmRemoveDialog } from "@/components/providers/confirm-remove-dialog";
import { KeyForm } from "@/components/providers/key-form";
import { ApiRequestError } from "@/lib/api/client-request";
import {
  asProvider, asService, type CustomProviderDraft, customProviderFailure, customProviderStatus, customProviderSummary, draftInput,CUSTOM_PROVIDER_TEXTS as TEXTS, 
} from "@/lib/connections/custom-providers";
import { PROVIDERS_TEXTS } from "@/lib/providers/texts";
import styles from "./connections.module.css";
import { CustomProviderForm, type FormProblem } from "./custom-provider-form";
import type { CustomProviders } from "./use-custom-providers";

const failureOf = (error: unknown): FormProblem => customProviderFailure(error instanceof ApiRequestError ? error.code : undefined);

/**
 * "Outros provedores" de Conexões (ADR 0098): os serviços de modelos que a pessoa liga com o próprio endereço e a própria chave. Fica
 * na tela com ou sem a chave do Composio.
 */
export function CustomProvidersSection({ state }: { state: CustomProviders }) {
  const { providers, canSave, failed, load, saveKey, create, update, remove } = state;
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  /** O provedor cuja chave este formulário mandou: só então o campo fala da resposta. */
  const [sent, setSent] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [removal, setRemoval] = useState<{ provider: CustomProviderDto; busy: boolean; failed: boolean } | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const removeButton = useRef<HTMLButtonElement>(null);

  function closeForm() {
    setAdding(false);
    requestAnimationFrame(() => addButton.current?.focus());
  }

  async function add(draft: CustomProviderDraft): Promise<FormProblem | undefined> {
    setNotice(null);
    let saved: CustomProviderDto;
    try {
      saved = await create({ ...draftInput(draft), baseUrl: draft.address.trim() });
    } catch (error) {
      return failureOf(error);
    }
    const reason = await saveKey(saved, draft.key.trim());
    closeForm();
    // O provedor já existe: a chave que faltou se cola na linha dele, sem preencher tudo de novo.
    if (reason) {
      setOpen(saved.id);
      setNotice({ ok: false, text: TEXTS.keyNotSaved(saved.name, reason) });
    }
    return undefined;
  }

  async function edit(provider: CustomProviderDto, draft: CustomProviderDraft): Promise<FormProblem | undefined> {
    setNotice(null);
    try {
      const input = draftInput(draft);
      await update(provider.id, input);
      setOpen(null);
      setNotice({ ok: true, text: TEXTS.saved(input.name) });
      return undefined;
    } catch (error) {
      return failureOf(error);
    }
  }

  async function confirmRemoval() {
    if (!removal) return;
    const { provider } = removal;
    setRemoval({ provider, busy: true, failed: false });
    try {
      await remove(provider.id);
      setRemoval(null);
      setOpen(null);
      setNotice({ ok: true, text: TEXTS.removed(provider.name) });
      requestAnimationFrame(() => addButton.current?.focus());
    } catch {
      setRemoval({ provider, busy: false, failed: true });
    }
  }

  return (
    <DetailSection title={TEXTS.title} count={providers?.length || undefined} labelId="conexoes-provedores">
      <div className={styles.providers}>
        <p className={styles.intro}>{TEXTS.intro}</p>
        {canSave ? null : <p className={styles.notice} role="alert">{PROVIDERS_TEXTS.notReady}</p>}
        {notice ? <p role={notice.ok ? "status" : "alert"} className={styles.notice} data-ok={notice.ok || undefined}>{notice.text}</p> : null}
        {providers === null ? (
          failed ? (
            <>
              <p className={styles.empty} role="alert">{TEXTS.loadFailed}</p>
              <button type="button" className={styles.action} onClick={() => void load()}>{TEXTS.retry}</button>
            </>
          ) : <p className={styles.empty}>{TEXTS.loading}</p>
        ) : (
          <>
            {providers.length > 0 ? (
              <ul className={styles.list}>
                {providers.map((provider) => {
                  const status = customProviderStatus(provider);
                  const opened = open === provider.id;
                  return (
                    <li key={provider.id} className={styles.providerItem}>
                      <div className={styles.keyRow}>
                        <span className={styles.logo} data-initial aria-hidden="true">{provider.name.slice(0, 1).toUpperCase()}</span>
                        <span className={styles.text}>
                          <span className={styles.name}>{provider.name}</span>
                          <span className={styles.sub}>{customProviderSummary(provider)}</span>
                          <span className={styles.keyStatus} data-alert={status.alert || undefined} role="status">{status.text}</span>
                        </span>
                        <button
                          type="button"
                          className={styles.action}
                          aria-expanded={opened}
                          aria-label={(opened ? TEXTS.closeLabel : TEXTS.editLabel)(provider.name)}
                          onClick={() => setOpen(opened ? null : provider.id)}
                        >
                          {opened ? TEXTS.close : TEXTS.edit}
                        </button>
                      </div>
                      {opened ? (
                        <div className={styles.providerPanel}>
                          <KeyForm
                            service={asService(provider)}
                            way="key"
                            provider={asProvider(provider)}
                            sent={sent === provider.id}
                            canSave={canSave}
                            onSave={async (value) => {
                              const problem = await saveKey(provider, value);
                              if (!problem) {
                                setSent(provider.id);
                                setNotice(null);
                              }
                              return problem;
                            }}
                          />
                          <CustomProviderForm provider={provider} canSave={canSave} onSubmit={(draft) => edit(provider, draft)} />
                          <button ref={removeButton} type="button" className={styles.action} data-danger onClick={() => setRemoval({ provider, busy: false, failed: false })}>
                            {TEXTS.remove}
                          </button>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : adding ? null : <p className={styles.empty}>{TEXTS.empty}</p>}
            {adding ? <CustomProviderForm canSave={canSave} onSubmit={add} onCancel={closeForm} /> : providers.length < MAX_CUSTOM_PROVIDERS ? (
              <button
                ref={addButton}
                type="button"
                className={styles.action}
                data-primary
                onClick={() => {
                  setNotice(null);
                  setAdding(true);
                }}
              >
                <Plus aria-hidden />
                {TEXTS.add}
              </button>
            ) : null}
          </>
        )}
      </div>
      {removal ? (
        <ConfirmRemoveDialog
          texts={{ title: TEXTS.removeQuestion(removal.provider.name), note: TEXTS.removeNote, confirm: TEXTS.confirmRemove, busy: TEXTS.removing, failed: TEXTS.removeFailed, cancel: TEXTS.cancel }}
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
