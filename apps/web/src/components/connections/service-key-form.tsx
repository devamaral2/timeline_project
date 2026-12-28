"use client";

import type { ComposioKeyFieldDto, ComposioKeyFormDto, ComposioToolkitDto } from "@repo/contracts";
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import formStyles from "@/components/providers/providers-screen.module.css";
import { dialogOverlayClass, dialogPanelClass, dialogTitleClass } from "@/components/ui/dialog-styles";
import { ApiRequestError } from "@/lib/api/client-request";
import { connectWithKey } from "@/lib/api/connections";
import { SEARCH_SERVICES, SERVICE_KEY_TEXTS as TEXTS } from "@/lib/connections/service-key-texts";
import { cn } from "@/lib/utils";
import { useForgetOnLeave } from "@/lib/vault/use-forget-on-leave";
import { isKeyMissing, safeHttpUrl } from "./connection-shared";
import styles from "./connections.module.css";

type Service = Pick<ComposioToolkitDto, "slug" | "name">;

interface ServiceKeyFormProps {
  service: Service;
  form: ComposioKeyFormDto;
  /** Já há conta deste serviço: salvar outra chave cria mais uma, e o formulário avisa. */
  hasAccount: boolean;
  onSaved: () => void;
  /** Falta a chave do próprio Composio: quem mostra o formulário passa a pedi-la. */
  onKeyMissing: () => void;
  onSavingChange?: (saving: boolean) => void;
  /** O botão ao lado de "Salvar no Composio", no modal. */
  secondary?: (saving: boolean) => ReactNode;
  autoFocus?: boolean;
}

const initialValues = (form: ComposioKeyFormDto): Record<string, string> =>
  Object.fromEntries(form.fields.map((field) => [field.name, field.secret ? "" : (field.defaultValue ?? "")]));

const isFilled = (field: ComposioKeyFieldDto, values: Record<string, string>): boolean =>
  !field.required || Boolean(values[field.name]?.trim());

/**
 * Os dados que um serviço sem login pede para ligar a conta, quase sempre só a chave de API. O que é digitado vive só nos
 * campos: sai quando o Composio aceita e quando a pessoa sai da página, e fica no lugar quando algo falha.
 */
export function ServiceKeyForm({ service, form, hasAccount, onSaved, onKeyMissing, onSavingChange, secondary, autoFocus }: ServiceKeyFormProps) {
  const id = useId();
  const firstField = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  const [values, setValues] = useState(() => initialValues(form));
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (autoFocus) firstField.current?.focus();
  }, [autoFocus]);

  useForgetOnLeave(() => setValues(initialValues(form)));

  const ready = form.fields.every((field) => isFilled(field, values));
  const helpUrl = safeHttpUrl(form.helpUrl);

  function changeSaving(next: boolean) {
    setSaving(next);
    onSavingChange?.(next);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving || !ready) return;
    changeSaving(true);
    setProblem(null);
    const credentials = Object.fromEntries(
      form.fields.flatMap((field) => {
        const value = values[field.name]?.trim();
        return value ? [[field.name, value]] : [];
      }),
    );
    try {
      await connectWithKey(service.slug, credentials);
      if (!mounted.current) return;
      setValues(initialValues(form));
      changeSaving(false);
      onSaved();
    } catch (error) {
      if (!mounted.current) return;
      changeSaving(false);
      if (isKeyMissing(error)) onKeyMissing();
      else setProblem(error instanceof ApiRequestError && error.kind === "invalid_input" ? TEXTS.rejected : TEXTS.failed);
    }
  }

  return (
    <form className={cn(formStyles.form, styles.serviceKey)} noValidate aria-label={TEXTS.formLabel(service.name)} onSubmit={(event) => void submit(event)}>
      {form.fields.map((field, index) => {
        const fieldId = `${id}-${index}`;
        const described = [problem ? `${id}-error` : null, field.description ? `${fieldId}-description` : null, `${id}-help`].filter(Boolean).join(" ");
        return (
          <div key={field.name} className={formStyles.field}>
            <label className={formStyles.label} htmlFor={fieldId}>{field.required ? field.label : TEXTS.optional(field.label)}</label>
            <input
              ref={index === 0 ? firstField : undefined}
              id={fieldId}
              className={formStyles.input}
              type={field.secret ? "password" : "text"}
              value={values[field.name] ?? ""}
              placeholder={field.secret ? TEXTS.placeholder : (field.defaultValue ?? undefined)}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              required={field.required}
              aria-invalid={problem ? true : undefined}
              aria-describedby={described}
              onChange={(event) => {
                const next = event.target.value;
                setValues((current) => ({ ...current, [field.name]: next }));
                setProblem(null);
              }}
            />
            {field.description ? <p id={`${fieldId}-description`} className={formStyles.help}>{field.description}</p> : null}
          </div>
        );
      })}
      {problem ? <p id={`${id}-error`} className={formStyles.error} role="alert">{problem}</p> : null}
      <p id={`${id}-help`} className={formStyles.help}>
        {TEXTS.help}
        {hasAccount ? ` ${TEXTS.anotherAccount}` : null}
        {SEARCH_SERVICES.includes(service.slug) ? ` ${TEXTS.searchHint}` : null}
      </p>
      {helpUrl ? <a className={styles.serviceKeyLink} href={helpUrl} target="_blank" rel="noopener noreferrer">{TEXTS.getKey(service.name)}</a> : null}
      <div className={formStyles.buttons}>
        <button type="submit" className={formStyles.primary} disabled={saving || !ready}>{saving ? TEXTS.saving : TEXTS.save}</button>
        {secondary?.(saving)}
      </div>
    </form>
  );
}

/** O modal de "Conectar" num serviço sem login: a chave é colada aqui, sem sair do app. */
export function ServiceKeyDialog({ onClose, ...formProps }: Omit<ServiceKeyFormProps, "onSavingChange" | "secondary" | "autoFocus"> & { onClose: () => void }) {
  const titleId = useId();
  const dialog = useRef<HTMLDivElement>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const opener = document.activeElement;
    return () => {
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !saving) onClose();
      if (event.key !== "Tab") return;
      // O Tab dá a volta dentro do modal, também quando o foco saiu dele (o botão que o tinha foi desativado).
      const stops = [...(dialog.current?.querySelectorAll<HTMLElement>("input, a[href], button") ?? [])].filter((stop) => !stop.hasAttribute("disabled"));
      const at = stops.indexOf(document.activeElement as HTMLElement);
      if (at !== -1 && stops[event.shiftKey ? at - 1 : at + 1]) return;
      event.preventDefault();
      stops.at(event.shiftKey ? -1 : 0)?.focus();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose, saving]);

  return createPortal(
    // biome-ignore lint/a11y/useKeyWithClickEvents: o clique fora fecha; pelo teclado, o Esc fecha (o efeito acima).
    <div
      ref={dialog}
      className={dialogOverlayClass}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={(event) => {
        if (event.target === event.currentTarget && !saving) onClose();
      }}
    >
      <div className={cn(dialogPanelClass, "max-w-md")}>
        <div className="flex flex-col gap-4 overflow-y-auto px-5 py-5 sm:px-6">
          <h2 id={titleId} className={dialogTitleClass}>{TEXTS.dialogTitle(formProps.service.name)}</h2>
          <ServiceKeyForm
            {...formProps}
            autoFocus
            onSavingChange={setSaving}
            secondary={(busy) => <button type="button" className={formStyles.outline} disabled={busy} onClick={onClose}>{TEXTS.cancel}</button>}
          />
        </div>
      </div>
    </div>,
    document.body,
  );
}
