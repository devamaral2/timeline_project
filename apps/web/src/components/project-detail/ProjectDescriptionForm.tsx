"use client";

import type { ProjectInfoDto } from "@repo/contracts";
import { type FormEvent, useState } from "react";
import { outlineButtonClass, primaryButtonClass } from "@/components/ui/button-styles";
import { updateProjectDescription } from "@/lib/api/projects";
import styles from "./project-detail.module.css";

/** O mesmo limite da API (`MAX_PROJECT_DESCRIPTION_LENGTH`). */
const MAX_DESCRIPTION_LENGTH = 2000;

export function ProjectDescriptionForm({ projectId, description, onCancel, onSaved }: {
  projectId: string;
  description: string;
  onCancel: () => void;
  onSaved: (saved: ProjectInfoDto) => void;
}) {
  const [draft, setDraft] = useState(description);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      onSaved(await updateProjectDescription(projectId, draft));
    } catch {
      setError("Não foi possível salvar a descrição. Tente novamente.");
      setSaving(false);
    }
  }

  return (
    <form className={styles.form} onSubmit={(event) => void save(event)}>
      <textarea
        className={styles.textarea}
        aria-label="Descrição do projeto"
        placeholder="Do que se trata este projeto?"
        maxLength={MAX_DESCRIPTION_LENGTH}
        rows={5}
        value={draft}
        disabled={saving}
        // biome-ignore lint/a11y/noAutofocus: o campo abre porque a pessoa pediu para escrever.
        autoFocus
        onChange={(event) => setDraft(event.target.value)}
      />
      {error ? <p role="alert" className={styles.error}>{error}</p> : null}
      <div className={styles.formActions}>
        <button type="button" className={outlineButtonClass} disabled={saving} onClick={onCancel}>Cancelar</button>
        <button type="submit" className={primaryButtonClass} disabled={saving}>{saving ? "Salvando…" : "Salvar"}</button>
      </div>
    </form>
  );
}
