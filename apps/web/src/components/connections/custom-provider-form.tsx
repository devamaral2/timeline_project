"use client";

import { CUSTOM_MODEL_ID_PATTERN, type CustomProviderDto, MAX_CUSTOM_MODEL_ID, MAX_CUSTOM_MODEL_NAME, MAX_CUSTOM_PROVIDER_ADDRESS, MAX_CUSTOM_PROVIDER_MODELS, MAX_CUSTOM_PROVIDER_NAME } from "@repo/contracts/custom-providers";
import { Plus, X } from "lucide-react";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import formStyles from "@/components/providers/providers-screen.module.css";
import { type CustomProviderDraft, type CustomProviderField, draftProblem, CUSTOM_PROVIDER_TEXTS as TEXTS } from "@/lib/connections/custom-providers";
import styles from "./connections.module.css";

type ModelRow = CustomProviderDraft["models"][number] & { row: number };

export interface FormProblem {
  field?: CustomProviderField;
  text: string;
}

/**
 * Um provedor da pessoa: nome, endereço, modelos e, ao adicionar, a chave. Ao editar, o endereço só aparece: ele não muda, para a
 * chave salva nunca ir a outro lugar. A chave vive só no campo, e sai dele quando a pessoa deixa a página.
 */
export function CustomProviderForm({ provider, canSave, onSubmit, onCancel }: {
  /** O que se edita; sem ele, o formulário adiciona um. */
  provider?: CustomProviderDto;
  canSave: boolean;
  /** Devolve o que dizer quando não deu para salvar. */
  onSubmit: (draft: CustomProviderDraft) => Promise<FormProblem | undefined>;
  onCancel?: () => void;
}) {
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const nextRow = useRef(provider?.models.length ?? 1);
  const [name, setName] = useState(provider?.name ?? "");
  const [address, setAddress] = useState(provider?.baseUrl ?? "");
  const [models, setModels] = useState<ModelRow[]>(() =>
    // O nome igual ao identificador é o de quem não deu nome.
    provider?.models.map((model, row) => ({ id: model.id, name: model.name === model.id ? "" : model.name, row })) ?? [{ id: "", name: "", row: 0 }]);
  const [key, setKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<FormProblem>();
  const editing = provider !== undefined;

  useEffect(() => {
    const forget = () => flushSync(() => setKey(""));
    window.addEventListener("pagehide", forget);
    return () => window.removeEventListener("pagehide", forget);
  }, []);

  useEffect(() => {
    if (problem) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [problem]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    const draft = { name, address, models, key };
    const wrong = draftProblem(draft, editing);
    if (wrong) return setProblem(wrong);
    setProblem(undefined);
    setSaving(true);
    const failed = await onSubmit(draft);
    setSaving(false);
    if (failed) setProblem(failed);
  }

  const change = <T,>(set: (value: T) => void) => (value: T) => {
    set(value);
    setProblem(undefined);
  };
  const changeModel = (row: number, patch: Partial<ModelRow>) => change(setModels)(models.map((model) => (model.row === row ? { ...model, ...patch } : model)));
  const invalid = (field: CustomProviderField) => problem?.field === field;
  const errorOf = (field: CustomProviderField) => (invalid(field) ? <p id={`${id}-error`} className={formStyles.error} role="alert">{problem?.text}</p> : null);
  const describe = (field: CustomProviderField, help?: string) => [invalid(field) ? `${id}-error` : "", help ?? ""].filter(Boolean).join(" ") || undefined;
  const plain = { autoComplete: "off", autoCapitalize: "none", autoCorrect: "off", spellCheck: false } as const;

  return (
    <form ref={form} className={`${formStyles.form} ${styles.providerForm}`} noValidate aria-label={editing ? TEXTS.editLabel(provider.name) : TEXTS.add} onSubmit={(event) => void submit(event)}>
      <div className={styles.field}>
        <label className={formStyles.label} htmlFor={`${id}-name`}>{TEXTS.name}</label>
        <input
          id={`${id}-name`} className={formStyles.input} value={name} maxLength={MAX_CUSTOM_PROVIDER_NAME} placeholder={TEXTS.namePlaceholder} autoComplete="off"
          aria-invalid={invalid("name") || undefined} aria-describedby={describe("name")} onChange={(event) => change(setName)(event.target.value)}
        />
        {errorOf("name")}
      </div>

      {editing ? (
        <div className={styles.field}>
          <span className={formStyles.label}>{TEXTS.address}</span>
          <span className={styles.lockedAddress}>{provider.baseUrl}</span>
          <p className={formStyles.help}>{TEXTS.addressLocked}</p>
        </div>
      ) : (
        <div className={styles.field}>
          <label className={formStyles.label} htmlFor={`${id}-address`}>{TEXTS.address}</label>
          <input
            id={`${id}-address`} className={formStyles.input} type="url" inputMode="url" value={address} maxLength={MAX_CUSTOM_PROVIDER_ADDRESS} placeholder={TEXTS.addressPlaceholder} {...plain}
            aria-invalid={invalid("address") || undefined} aria-describedby={describe("address", `${id}-address-help`)} onChange={(event) => change(setAddress)(event.target.value)}
          />
          {errorOf("address")}
          <p id={`${id}-address-help`} className={formStyles.help}>{TEXTS.addressHelp}</p>
        </div>
      )}

      <fieldset className={styles.models} aria-describedby={describe("models", `${id}-models-help`)}>
        <legend className={formStyles.label}>{TEXTS.models}</legend>
        <p id={`${id}-models-help`} className={formStyles.help}>{TEXTS.modelsHelp}</p>
        {models.map((model, index) => (
          <div key={model.row} className={styles.modelRow}>
            <input
              className={formStyles.input} value={model.id} maxLength={MAX_CUSTOM_MODEL_ID} placeholder={TEXTS.modelId} aria-label={`${TEXTS.modelId} ${index + 1}`} {...plain}
              aria-invalid={(invalid("models") && (index === 0 || (model.id.trim() && !CUSTOM_MODEL_ID_PATTERN.test(model.id.trim())))) || undefined}
              onChange={(event) => changeModel(model.row, { id: event.target.value })}
            />
            <input
              className={formStyles.input} value={model.name} maxLength={MAX_CUSTOM_MODEL_NAME} placeholder={TEXTS.modelName} aria-label={`${TEXTS.modelName} ${index + 1}`} autoComplete="off"
              onChange={(event) => changeModel(model.row, { name: event.target.value })}
            />
            {models.length > 1 ? (
              <button type="button" className={styles.action} aria-label={TEXTS.removeModel(index + 1)} onClick={() => change(setModels)(models.filter(({ row }) => row !== model.row))}>
                <X aria-hidden />
              </button>
            ) : null}
          </div>
        ))}
        {errorOf("models")}
        {models.length < MAX_CUSTOM_PROVIDER_MODELS ? (
          <button type="button" className={styles.action} onClick={() => setModels([...models, { id: "", name: "", row: nextRow.current++ }])}>
            <Plus aria-hidden />
            {TEXTS.addModel}
          </button>
        ) : null}
      </fieldset>

      {editing ? null : (
        <div className={styles.field}>
          <label className={formStyles.label} htmlFor={`${id}-key`}>{TEXTS.key}</label>
          <input
            id={`${id}-key`} className={formStyles.input} type="password" value={key} placeholder={TEXTS.keyPlaceholder} disabled={!canSave} {...plain}
            aria-invalid={invalid("key") || undefined} aria-describedby={describe("key")} onChange={(event) => change(setKey)(event.target.value)}
          />
          {errorOf("key")}
        </div>
      )}

      {problem && !problem.field ? <p className={formStyles.error} role="alert">{problem.text}</p> : null}
      <div className={formStyles.buttons}>
        <button type="submit" className={formStyles.primary} disabled={saving || (!editing && !canSave)}>
          {editing ? (saving ? TEXTS.saving : TEXTS.save) : saving ? TEXTS.adding : TEXTS.submit}
        </button>
        {onCancel ? <button type="button" className={formStyles.ghost} disabled={saving} onClick={onCancel}>{TEXTS.cancel}</button> : null}
      </div>
    </form>
  );
}
