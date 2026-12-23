"use client";

import { VAULT_KEY_MIN_LENGTH } from "@repo/contracts/vault";
import type { ProviderDto } from "@repo/contracts/providers";
import { type FormEvent, type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { KeyWay, Service } from "@/lib/models-and-agents/services";
import { MODELS_TEXTS as TEXTS } from "@/lib/models-and-agents/texts";
import styles from "./models-screen.module.css";

/**
 * Onde a chave é colada. O valor vive só no campo: sai quando o servidor o recebe, quando o formulário fecha e quando a
 * pessoa sai da página. `sent` é quando a chave deste formulário está sendo conferida.
 */
export function KeyForm({ service, way, provider, sent, onSave, onClose }: {
  service: Service;
  way: KeyWay;
  provider: ProviderDto;
  sent: boolean;
  /** Devolve o que dizer quando não deu para salvar. */
  onSave: (value: string) => Promise<string | undefined>;
  onClose: () => void;
}) {
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string>();

  useEffect(() => {
    field.current?.focus({ preventScroll: true });
  }, []);

  // Sair da página, inclusive para o cache de voltar do navegador, apaga o que foi digitado.
  useEffect(() => {
    const forget = () => flushSync(() => setDraft(""));
    window.addEventListener("pagehide", forget);
    return () => window.removeEventListener("pagehide", forget);
  }, []);

  const waiting = sent && !draft ? provider.candidate : null;
  const checking = waiting?.status === "checking" && !waiting.checkFailed;
  let answer: string | undefined;
  if (waiting?.status === "rejected") answer = provider.current ? TEXTS.refusedKeepingNext : TEXTS.refusedNext;
  else if (waiting?.checkFailed) answer = TEXTS.noAnswerNext;
  const message = problem ?? answer;
  const busy = saving || checking;

  // O formulário inteiro, com "Ligar", fica acima da busca: ao abrir e quando um aviso o faz crescer.
  // Com chaves: o `scrollIntoView` do navegador devolve uma promessa, que o efeito tomaria por limpeza.
  // biome-ignore lint/correctness/useExhaustiveDependencies: o aviso não entra no corpo, mas muda a altura do formulário.
  useEffect(() => {
    form.current?.scrollIntoView?.({ block: "nearest" });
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
    if (event.key !== "Escape") return;
    event.stopPropagation();
    onClose();
  }

  return (
    <form ref={form} className={styles.form} noValidate onSubmit={(event) => void submit(event)} onKeyDown={onKeyDown}>
      <label className={styles.label} htmlFor={id}>{way === "plan" ? TEXTS.keyField(TEXTS.planOf) : TEXTS.keyField(service.of)}</label>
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
        aria-invalid={message ? true : undefined}
        aria-describedby={message ? `${id}-error ${id}-help` : `${id}-help`}
        onChange={(event) => {
          setDraft(event.target.value);
          setProblem(undefined);
        }}
      />
      {message ? <p id={`${id}-error`} className={styles.error} role="alert">{message}</p> : null}
      <p id={`${id}-help`} className={styles.help}>{way === "plan" ? TEXTS.planHelp : TEXTS.keyHelp(service.who)}</p>
      <div className={styles.buttons}>
        <button type="submit" className={styles.primary} disabled={busy || draft.trim().length < VAULT_KEY_MIN_LENGTH}>
          {saving ? TEXTS.connecting : checking ? TEXTS.confirming : TEXTS.connect}
        </button>
        <button type="button" className={styles.ghost} onClick={onClose}>{TEXTS.cancel}</button>
      </div>
    </form>
  );
}
