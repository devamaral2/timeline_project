"use client";

import { VAULT_KEY_MIN_LENGTH } from "@repo/contracts/vault";
import type { ProviderDto } from "@repo/contracts/providers";
import { type FormEvent, type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import type { KeyWay, Service } from "@/lib/providers/services";
import { CUSTOM_API_TEXTS } from "@/lib/providers/custom-texts";
import { PROVIDERS_TEXTS as TEXTS } from "@/lib/providers/texts";
import { useForgetOnLeave } from "@/lib/vault/use-forget-on-leave";
import styles from "./providers-screen.module.css";

function help(service: Service, way: KeyWay): string {
  if (way === "plan") return TEXTS.planHelp;
  if (service.custom) return CUSTOM_API_TEXTS.rowKeyHelp;
  return (service.tool ? TEXTS.toolHelp : TEXTS.keyHelp)(service.who);
}

/** A chave enviada junto com o cadastro de uma API que não foi salva, e por quê. */
export interface UnsavedKey {
  value: string;
  problem: string;
  /** O formulário já a tem no campo: quem a guardava a esquece. */
  onTaken: () => void;
}

/**
 * Onde a chave é colada, à vista na linha aberta. O valor vive só no campo: sai quando o servidor o recebe, quando a linha fecha
 * e quando a pessoa sai da página. `sent` é quando a chave deste formulário está sendo conferida.
 */
export function KeyForm({ service, way, provider, sent, canSave, unsaved, onSave }: {
  service: Service;
  way: KeyWay;
  provider: ProviderDto;
  sent: boolean;
  /** Sem o vault não há como salvar. */
  canSave: boolean;
  /** Já vem no campo, com o motivo ao lado, para tentar de novo. */
  unsaved?: UnsavedKey | undefined;
  /** Devolve o que dizer quando não deu para salvar. */
  onSave: (value: string) => Promise<string | undefined>;
}) {
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const [draft, setDraft] = useState(unsaved?.value ?? "");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | undefined>(unsaved?.problem);

  useForgetOnLeave(() => setDraft(""));

  const taken = unsaved?.onTaken;
  useEffect(() => taken?.(), [taken]);

  const waiting = sent && !draft ? provider.candidate : null;
  const checking = waiting?.status === "checking" && !waiting.checkFailed;
  let answer: string | undefined;
  if (waiting?.status === "rejected") answer = provider.current ? TEXTS.refusedKeepingNext : TEXTS.refusedNext;
  else if (waiting?.checkFailed) answer = service.custom ? CUSTOM_API_TEXTS.noAnswerNext : TEXTS.noAnswerNext;
  const message = problem ?? answer;
  const busy = saving || checking;
  const hasKey = Boolean(provider.current || provider.candidate);
  const of = way === "plan" ? TEXTS.planOf : service.of;

  // O formulário inteiro, com "Salvar", fica acima da busca quando um aviso o faz crescer.
  // Com chaves: o `scrollIntoView` do navegador devolve uma promessa, que o efeito tomaria por limpeza.
  useEffect(() => {
    if (message) form.current?.scrollIntoView?.({ block: "nearest" });
  }, [message]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const value = draft.trim();
    if (saving || value.length < VAULT_KEY_MIN_LENGTH) return;
    setSaving(true);
    setProblem(undefined);
    const failed = await onSave(value);
    setSaving(false);
    // A chave que não foi salva fica no campo, para tentar de novo.
    if (failed) setProblem(failed);
    else setDraft("");
    field.current?.focus();
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== "Escape" || !draft) return;
    event.stopPropagation();
    setDraft("");
    setProblem(undefined);
  }

  return (
    <form ref={form} className={styles.form} noValidate onSubmit={(event) => void submit(event)} onKeyDown={onKeyDown}>
      <label className={styles.label} htmlFor={id}>{(hasKey ? TEXTS.newKeyField : TEXTS.keyField)(of)}</label>
      <input
        ref={field}
        id={id}
        className={styles.input}
        type="password"
        value={draft}
        placeholder={TEXTS.keyPlaceholder}
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        disabled={!canSave}
        aria-invalid={message ? true : undefined}
        aria-describedby={message ? `${id}-error ${id}-help` : `${id}-help`}
        onChange={(event) => {
          setDraft(event.target.value);
          setProblem(undefined);
        }}
      />
      {message ? <p id={`${id}-error`} className={styles.error} role="alert">{message}</p> : null}
      <p id={`${id}-help`} className={styles.help}>{help(service, way)}</p>
      <div className={styles.buttons}>
        <button type="submit" className={styles.primary} aria-label={TEXTS.saveLabel(of)} disabled={!canSave || busy || draft.trim().length < VAULT_KEY_MIN_LENGTH}>
          {saving ? TEXTS.saving : checking ? TEXTS.confirming : TEXTS.save}
        </button>
      </div>
    </form>
  );
}
