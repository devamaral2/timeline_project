import { type FormEvent, useId, useState } from "react";
import { DatePicker, TimePicker } from "@/components/edit/pickers";
import styles from "./generative-ui.module.css";
import { fieldLabel, formMessage, initialValue, isMissing, type FormField, type FieldValue } from "./form-model";

/**
 * Os campos que o agente pediu, preenchidos de uma vez. Enviar monta uma mensagem em texto, a mesma que a pessoa
 * escreveria: a conversa guarda o que foi pedido e o modelo le a resposta sem saber de formulario.
 */
export function GeneratedForm({ intent, fields, submit, onSend }: { intent: string; fields: FormField[]; submit: string; onSend?: (text: string) => void }) {
  const id = useId();
  const [edited, setEdited] = useState<Record<number, FieldValue>>({});
  const [tried, setTried] = useState(false);
  // O valor inicial e lido a cada vez: enquanto a resposta chega, os campos ainda aparecem um a um.
  const valueAt = (index: number): FieldValue => edited[index] ?? initialValue(fields[index]);
  const change = (index: number, value: FieldValue) => setEdited((current) => ({ ...current, [index]: value }));

  function send(submission: FormEvent) {
    submission.preventDefault();
    setTried(true);
    if (!onSend || fields.some((field, index) => isMissing(field, valueAt(index)))) return;
    onSend(formMessage(intent, fields.map((field, index) => ({ field, value: valueAt(index) }))));
  }

  return (
    <form className={styles.form} onSubmit={send} noValidate aria-label={submit}>
      <fieldset disabled={!onSend} className={styles.fields}>
        {fields.map((field, index) => {
          const fieldId = `${id}-${index}`;
          const missing = tried && isMissing(field, valueAt(index));
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: os campos nao mudam de ordem; a posicao e a identidade.
            <div key={index} className={styles.field}>
              <FieldControl id={fieldId} field={field} value={valueAt(index)} missing={missing} onChange={(value) => change(index, value)} />
              {missing ? <p id={`${fieldId}-erro`} className={styles.fieldError}>Preencha este campo.</p> : null}
            </div>
          );
        })}
        <button type="submit" className={styles.primary}>{submit}</button>
      </fieldset>
    </form>
  );
}

interface ControlProps {
  id: string;
  field: FormField;
  value: FieldValue;
  missing: boolean;
  onChange: (value: FieldValue) => void;
}

function FieldControl({ id, field, value, missing, onChange }: ControlProps) {
  const describedBy = missing ? `${id}-erro` : undefined;
  const label = fieldLabel(field);
  if (field.type === "choice") {
    const chosen = Array.isArray(value) ? value : [value];
    const toggle = (option: string) => {
      if (!field.many) return onChange(chosen.includes(option) ? "" : option);
      onChange(chosen.includes(option) ? chosen.filter((entry) => entry !== option) : [...chosen.filter(Boolean), option]);
    };
    return (
      <fieldset className={styles.choices}>
        <legend>{label}</legend>
        {field.options.map((option) => (
          <button key={option} type="button" aria-pressed={chosen.includes(option)} onClick={() => toggle(option)}>{option}</button>
        ))}
      </fieldset>
    );
  }
  const text = typeof value === "string" ? value : "";
  if (field.type === "date") {
    const [day = "", time = ""] = text.split("T");
    return (
      <>
        <span className={styles.label} id={`${id}-rotulo`}>{label}</span>
        <div className={styles.dateRow}>
          <DatePicker id={id} label={field.label} value={day} invalid={missing} describedBy={describedBy} onChange={(next) => onChange(field.withTime ? `${next}T${time}` : next)} />
          {field.withTime ? <TimePicker id={`${id}-hora`} label={`${field.label}, hora`} value={time} invalid={missing} describedBy={describedBy} onChange={(next) => onChange(`${day}T${next}`)} /> : null}
        </div>
      </>
    );
  }
  return (
    <>
      <label className={styles.label} htmlFor={id}>{label}</label>
      <input
        id={id}
        className={styles.input}
        inputMode={field.type === "number" ? "decimal" : undefined}
        value={text}
        maxLength={500}
        autoComplete="off"
        aria-invalid={missing || undefined}
        aria-describedby={describedBy}
        onChange={(input) => onChange(input.target.value)}
      />
    </>
  );
}

