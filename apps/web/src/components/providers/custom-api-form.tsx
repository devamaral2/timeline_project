"use client";

import type { ProviderDto } from "@repo/contracts/providers";
import { MAX_CUSTOM_MODEL_TEXT, MAX_CUSTOM_PROVIDER_MODELS, MAX_CUSTOM_PROVIDER_NAME, MAX_CUSTOM_PROVIDER_URL } from "@repo/contracts/providers";
import { ChevronDown, Plus, X } from "lucide-react";
import { type FormEvent, type HTMLInputTypeAttribute, useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  CUSTOM_API_FORMATS, customApiAddress, type CustomApiDraft, customApiDraft, type CustomApiProblem, customApiProblem, type CustomModelDraft, emptyCustomModel,
} from "@/lib/providers/custom";
import { CUSTOM_API_TEXTS as TEXTS } from "@/lib/providers/custom-texts";
import { PROVIDERS_TEXTS } from "@/lib/providers/texts";
import styles from "./providers-screen.module.css";

type FieldName = CustomApiProblem["field"];
const fieldKey = (field: FieldName, model?: number) => (model === undefined ? field : `${field}-${model}`);

/**
 * O cadastro de uma API personalizada (ADR 0098), para adicionar ou editar. A chave só entra ao adicionar, e vive só no campo: sai
 * quando o formulário fecha e quando a pessoa sai da página.
 */
export function CustomApiForm({ provider, canSaveKey, onSubmit, onCancel }: {
  /** A API que já existe; sem ela, o formulário adiciona uma. */
  provider?: ProviderDto;
  /** Sem o vault não há como salvar a chave. */
  canSaveKey: boolean;
  /** Devolve o que dizer quando não deu para salvar. */
  onSubmit: (draft: CustomApiDraft) => Promise<string | undefined>;
  onCancel: () => void;
}) {
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const creating = !provider;
  const [draft, setDraft] = useState<CustomApiDraft>(() => customApiDraft(provider));
  const [problem, setProblem] = useState<CustomApiProblem>();
  const [failure, setFailure] = useState<string>();
  const [saving, setSaving] = useState(false);

  const focus = (key: string) => form.current?.querySelector<HTMLElement>(`[data-field="${key}"]`)?.focus();
  useEffect(() => form.current?.querySelector<HTMLElement>("input")?.focus(), []);

  // Sair da página, inclusive para o cache de voltar do navegador, apaga a chave digitada.
  useEffect(() => {
    const forget = () => flushSync(() => setDraft((current) => ({ ...current, key: "" })));
    window.addEventListener("pagehide", forget);
    return () => window.removeEventListener("pagehide", forget);
  }, []);

  function change(patch: Partial<CustomApiDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setProblem(undefined);
    setFailure(undefined);
  }
  const changeModel = (position: number, patch: Partial<CustomModelDraft>) =>
    change({ models: draft.models.map((model, index) => (index === position ? { ...model, ...patch } : model)) });

  function addModel() {
    const position = draft.models.length;
    flushSync(() => change({ models: [...draft.models, emptyCustomModel()] }));
    focus(fieldKey("id", position));
  }

  function removeModel(position: number) {
    flushSync(() => change({ models: draft.models.filter((_model, index) => index !== position) }));
    focus(fieldKey("id", Math.min(position, draft.models.length - 2)));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    const found = customApiProblem(draft, creating);
    if (found) {
      flushSync(() => setProblem(found));
      return focus(fieldKey(found.field, found.model));
    }
    setSaving(true);
    setFailure(undefined);
    const failed = await onSubmit(draft);
    // Salvo, quem o abriu já o fechou.
    if (!failed) return;
    setSaving(false);
    setFailure(failed);
  }

  /** O problema deste campo e o que o leitor de tela lê junto dele. */
  function described(field: FieldName, model?: number, help?: string) {
    const key = fieldKey(field, model);
    const text = problem && fieldKey(problem.field, problem.model) === key ? problem.text : undefined;
    const ids = [text ? `${id}-${key}-error` : "", help ? `${id}-${key}-help` : ""].filter(Boolean).join(" ");
    return { key, text, props: { id: `${id}-${key}`, "data-field": key, "aria-invalid": text ? true : undefined, "aria-describedby": ids || undefined } as const };
  }

  function text(field: FieldName, label: string, value: string, onChange: (value: string) => void, more: {
    model?: number; help?: string; placeholder?: string; maxLength?: number; type?: HTMLInputTypeAttribute; numeric?: boolean; plain?: boolean; disabled?: boolean;
  } = {}) {
    const { key, text: wrong, props } = described(field, more.model, more.help);
    return (
      <div className={styles.field}>
        <label className={styles.label} htmlFor={props.id}>{label}</label>
        <input
          {...props}
          className={styles.input}
          type={more.type ?? "text"}
          inputMode={more.numeric ? "numeric" : undefined}
          value={value}
          placeholder={more.placeholder}
          maxLength={more.maxLength}
          autoComplete="off"
          autoCapitalize={more.plain ? "none" : undefined}
          autoCorrect={more.plain ? "off" : undefined}
          spellCheck={more.plain ? false : undefined}
          disabled={more.disabled}
          onChange={(event) => onChange(event.target.value)}
        />
        {wrong ? <p id={`${id}-${key}-error`} className={styles.error} role="alert">{wrong}</p> : null}
        {more.help ? <p id={`${id}-${key}-help`} className={styles.help}>{more.help}</p> : null}
      </div>
    );
  }

  const check = (label: string, checked: boolean, onChange: (checked: boolean) => void) => (
    <label className={styles.choice}>
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      {label}
    </label>
  );

  const anthropic = draft.api === "anthropic-messages";
  return (
    <form ref={form} className={styles.apiForm} noValidate aria-label={provider ? TEXTS.editLabel(provider.name) : TEXTS.newTitle} onSubmit={(event) => void submit(event)}>
      {creating ? <h3 className={styles.apiTitle}>{TEXTS.newTitle}</h3> : null}
      {text("name", TEXTS.nameField, draft.name, (name) => change({ name }), { placeholder: TEXTS.namePlaceholder, maxLength: MAX_CUSTOM_PROVIDER_NAME })}
      {provider?.custom ? (
        <div className={styles.field}>
          <span className={styles.label}>{TEXTS.urlField}</span>
          <span className={styles.address}>{customApiAddress(provider.custom)}</span>
          <p className={styles.help}>{TEXTS.urlFixed}</p>
        </div>
      ) : text("baseUrl", TEXTS.urlField, draft.baseUrl, (baseUrl) => change({ baseUrl }), {
        placeholder: TEXTS.urlPlaceholder, help: anthropic ? TEXTS.urlHelpAnthropic : TEXTS.urlHelpOpenai, maxLength: MAX_CUSTOM_PROVIDER_URL, type: "url", plain: true,
      })}

      <fieldset className={styles.group}>
        <legend className={styles.label}>{TEXTS.formatField}</legend>
        {CUSTOM_API_FORMATS.map((format) => (
          <label key={format.api} className={styles.choice}>
            <input type="radio" name={`${id}-format`} checked={draft.api === format.api} onChange={() => change({ api: format.api })} />
            {format.label}
          </label>
        ))}
        {anthropic
          ? check(TEXTS.bearer, draft.authHeader, (authHeader) => change({ authHeader }))
          : <p className={styles.help}>{TEXTS.bearerAlways}</p>}
      </fieldset>

      <fieldset className={styles.group}>
        <legend className={styles.label}>{TEXTS.modelsField}</legend>
        <p className={styles.help}>{TEXTS.modelsHelp}</p>
        {draft.models.map((model, position) => {
          const wrong = problem?.model === position && problem.field !== "id";
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: os modelos não trocam de lugar, e tudo o que se digita vem do rascunho
            <fieldset key={position} className={styles.modelDraft}>
              <legend className={styles.srOnly}>{TEXTS.modelTitle(position + 1)}</legend>
              <div className={styles.modelHead}>
                <span className={styles.modelNumber} aria-hidden>{TEXTS.modelTitle(position + 1)}</span>
                {draft.models.length > 1 ? (
                  <button type="button" className={styles.clear} aria-label={TEXTS.removeModel(position + 1)} onClick={() => removeModel(position)}><X aria-hidden /></button>
                ) : null}
              </div>
              {text("id", TEXTS.modelId, model.id, (value) => changeModel(position, { id: value }), {
                model: position, placeholder: TEXTS.modelIdPlaceholder, maxLength: MAX_CUSTOM_MODEL_TEXT, plain: true,
              })}
              <div className={styles.field}>
                <label className={styles.label} htmlFor={`${id}-name-${position}`}>{TEXTS.modelName}</label>
                <input
                  id={`${id}-name-${position}`} className={styles.input} value={model.name} placeholder={TEXTS.modelNamePlaceholder} maxLength={MAX_CUSTOM_MODEL_TEXT}
                  autoComplete="off" onChange={(event) => changeModel(position, { name: event.target.value })}
                />
              </div>
              {check(TEXTS.reasoning, model.reasoning, (reasoning) => changeModel(position, { reasoning }))}
              {check(TEXTS.images, model.images, (images) => changeModel(position, { images }))}
              <details className={styles.more} open={wrong || undefined}>
                <summary><ChevronDown aria-hidden />{TEXTS.moreOptions}</summary>
                {text("contextWindow", TEXTS.contextWindow, model.contextWindow, (value) => changeModel(position, { contextWindow: value }), { model: position, numeric: true, maxLength: 9 })}
                {text("maxTokens", TEXTS.maxTokens, model.maxTokens, (value) => changeModel(position, { maxTokens: value }), { model: position, numeric: true, maxLength: 9 })}
              </details>
            </fieldset>
          );
        })}
        {draft.models.length < MAX_CUSTOM_PROVIDER_MODELS ? (
          <button type="button" className={styles.ghost} data-start onClick={addModel}><Plus aria-hidden />{TEXTS.addModel}</button>
        ) : null}
      </fieldset>

      {creating ? text("key", TEXTS.keyField, draft.key, (key) => change({ key }), {
        placeholder: PROVIDERS_TEXTS.keyPlaceholder, help: TEXTS.keyHelp, type: "password", plain: true, disabled: !canSaveKey,
      }) : null}

      {failure ? <p className={styles.error} role="alert">{failure}</p> : null}
      <div className={styles.buttons}>
        <button type="submit" className={styles.primary} disabled={saving}>{saving ? TEXTS.saving : creating ? TEXTS.create : TEXTS.save}</button>
        <button type="button" className={styles.ghost} disabled={saving} onClick={onCancel}>{TEXTS.cancel}</button>
      </div>
    </form>
  );
}
