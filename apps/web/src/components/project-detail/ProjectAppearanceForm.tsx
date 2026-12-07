"use client";

import type { ProjectColorId, ProjectGlyphId, ProjectInfoDto } from "@repo/contracts";
import { type CSSProperties, type FormEvent, useMemo, useState } from "react";
import { GlyphDrawing, ProjectMark } from "@/components/projects/project-line";
import { outlineButtonClass, primaryButtonClass } from "@/components/ui/button-styles";
import { updateProject } from "@/lib/api/projects";
import { useProjectMarkCatalog } from "@/lib/projects/mark-catalog";
import { projectMarkStyle } from "@/lib/projects/project-mark";
import styles from "./project-detail.module.css";

function normalizeSearch(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

export function ProjectAppearanceForm({ project, onCancel, onSaved }: {
  project: ProjectInfoDto;
  onCancel: () => void;
  onSaved: (saved: ProjectInfoDto) => void;
}) {
  const [glyph, setGlyph] = useState<ProjectGlyphId | null>(project.glyphChosen ? project.glyph : null);
  const [color, setColor] = useState<ProjectColorId | null>(project.color ?? null);
  const [glyphQuery, setGlyphQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const catalog = useProjectMarkCatalog();
  const chosenColor = catalog?.colors.find((item) => item.id === color);
  // Sem catálogo não há o que escolher: a cor marcada é a que o projeto já tem, com o matiz dele.
  const chosenHue = chosenColor ? chosenColor.hue : project.hue;
  const preview: ProjectInfoDto = {
    ...project,
    glyph: glyph ?? project.automatic.glyph,
    glyphChosen: glyph !== null,
    hue: color ? chosenHue : project.automatic.hue,
    color: color ?? undefined,
  };
  const previewNeutral = preview.hue === null;
  const previewGlyphLabel = catalog?.glyphs.find((item) => item.id === preview.glyph)?.label ?? "Glifo";
  const previewColorLabel = color ? (chosenColor?.label ?? "Escolhida") : "Automática";

  const filteredSections = useMemo(() => {
    const query = normalizeSearch(glyphQuery);
    return (catalog?.categories ?? []).map((category) => {
      const categoryMatches = query.length > 0 && normalizeSearch(category.label).includes(query);
      const items = (catalog?.glyphs ?? []).filter((item) => {
        if (item.category !== category.id) return false;
        if (!query || categoryMatches) return true;
        return normalizeSearch(item.label).includes(query) || normalizeSearch(item.id).includes(query);
      });
      return { category, items };
    }).filter((section) => section.items.length > 0);
  }, [catalog, glyphQuery]);

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      onSaved(await updateProject(project.id, { glyph, color }));
    } catch {
      setError("Não foi possível salvar a aparência. Tente novamente.");
      setSaving(false);
    }
  }

  return (
    <form className={styles.form} onSubmit={(event) => void save(event)}>
      <div className={styles.appearancePreview} data-appearance-preview>
        <ProjectMark project={preview} />
        <span className={styles.appearancePreviewName}>{project.name}</span>
        <span className={styles.appearancePreviewMeta}>
          {previewGlyphLabel}
          {glyph === null ? " (automático)" : ""}
          {" · "}
          {previewColorLabel}
        </span>
      </div>

      <div className={styles.appearanceGroup}>
        <div className={styles.appearanceGroupHead}>
          <span className={styles.appearanceGroupLabel}>Glifo</span>
          <button
            type="button"
            className={styles.autoButton}
            aria-pressed={glyph === null}
            disabled={saving}
            onClick={() => setGlyph(null)}
          >
            Automático
          </button>
        </div>
        <fieldset className={styles.glyphCatalog} aria-label="Escolher glifo do projeto">
          <input
            type="search"
            className={styles.glyphSearch}
            aria-label="Buscar glifo"
            placeholder="Buscar glifo…"
            value={glyphQuery}
            disabled={saving}
            onChange={(event) => setGlyphQuery(event.target.value)}
          />
          <div className={styles.glyphScroll}>
            {!catalog ? (
              <p className={styles.glyphEmpty}>Os glifos ainda não carregaram.</p>
            ) : filteredSections.length === 0 ? (
              <p className={styles.glyphEmpty}>Nenhum glifo encontrado.</p>
            ) : (
              filteredSections.map(({ category, items }) => (
                <div key={category.id} className={styles.glyphSection}>
                  <span className={styles.glyphSectionTitle}>{category.label}</span>
                  <div className={styles.glyphGrid}>
                    {items.map((item) => {
                      const selected = glyph === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          className={styles.glyphButton}
                          aria-label={item.label}
                          aria-pressed={selected}
                          data-glyph-option={item.id}
                          data-selected={selected ? "true" : undefined}
                          data-neutral={selected && previewNeutral ? "true" : undefined}
                          style={selected ? projectMarkStyle(preview) : undefined}
                          disabled={saving}
                          title={item.label}
                          // O id é o do catálogo, que o servidor valida.
                          onClick={() => setGlyph(item.id as ProjectGlyphId)}
                        >
                          <GlyphDrawing catalog={catalog} paths={item.paths} size={16} />
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
        </fieldset>
      </div>

      <div className={styles.appearanceGroup}>
        <div className={styles.appearanceGroupHead}>
          <span className={styles.appearanceGroupLabel}>Cor</span>
          <button
            type="button"
            className={styles.autoButton}
            aria-pressed={color === null}
            disabled={saving}
            onClick={() => setColor(null)}
          >
            Automática
          </button>
        </div>
        <fieldset className={styles.colorRow} aria-label="Escolher cor do projeto">
          {(catalog?.colors ?? []).map((item) => {
            const selected = color === item.id;
            const style = item.hue !== null ? ({ "--swatch-hue": item.hue } as CSSProperties) : undefined;
            return (
              <button
                key={item.id}
                type="button"
                className={styles.colorButton}
                aria-label={item.label}
                aria-pressed={selected}
                data-color-option={item.id}
                data-selected={selected ? "true" : undefined}
                data-neutral={item.hue === null ? "true" : undefined}
                style={style}
                disabled={saving}
                title={item.label}
                onClick={() => setColor(item.id as ProjectColorId)}
              >
                <span className={styles.colorDot} aria-hidden="true" />
              </button>
            );
          })}
        </fieldset>
      </div>

      {error ? <p role="alert" className={styles.error}>{error}</p> : null}

      <div className={styles.formActions}>
        <button type="button" className={outlineButtonClass} disabled={saving} onClick={onCancel}>Cancelar</button>
        <button type="submit" className={primaryButtonClass} disabled={saving}>{saving ? "Salvando…" : "Salvar"}</button>
      </div>
    </form>
  );
}
