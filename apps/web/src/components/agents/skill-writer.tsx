import { RenderedFile } from "@/components/notes/RenderedFile";
import { ApiError } from "@/lib/api/authed-fetch";
import { ApiRequestError } from "@/lib/api/client-request";
import { readSkillFiles } from "@/lib/api/person-skills";
import { deleteSkill, writeSkill } from "@/lib/model-picker/person-agents-store";
import { skillErrorText } from "@/lib/person-agents/skills";
import { AGENT_TEXTS as TEXTS } from "@/lib/person-agents/texts";
import { SKILL_TEXT_FIELDS, type SkillTextErrors, type SkillTextField, skillTextErrors, skillTextRefusal, writtenText } from "@/lib/person-agents/written-skills";
import { cn } from "@/lib/utils";
import { type InstalledSkillDto, skillFileText, skillText, type SkillTextInput } from "@repo/contracts";
import { ChevronLeft, Trash2 } from "lucide-react";
import { type FormEvent, type KeyboardEvent, type RefObject, useEffect, useId, useRef, useState } from "react";
import form from "./agent-form.module.css";
import reader from "./file-reader.module.css";
import installer from "./skill-installer.module.css";
import styles from "./skill-writer.module.css";

export interface SkillWriterProps {
  ref: RefObject<HTMLDivElement | null>;
  /** A skill em edição; `null` cria uma. */
  skill: InstalledSkillDto | null;
  /** O que já estava escrito da nova. */
  text: SkillTextInput;
  /** A nova muda na ficha, que a guarda enquanto estiver aberta. */
  onText: (text: SkillTextInput) => void;
  installed: readonly InstalledSkillDto[];
  /** O texto pronto no lugar dos campos. */
  ready: boolean;
  onReady: (ready: boolean) => void;
  /** Enquanto grava, nada fecha. */
  busyRef: RefObject<boolean>;
  onSaved: (skill: InstalledSkillDto) => void;
  onRemoved: (skill: InstalledSkillDto) => void;
  onClose: () => void;
}

/** "Criar skill" (ADR 0110), por cima da ficha: o nome, quando usar e o passo a passo viram o `SKILL.md`. Também edita e remove uma criada. */
export function SkillWriter({ ref, skill, text: draft, onText, installed, ready, onReady, busyRef, onSaved, onRemoved, onClose }: SkillWriterProps) {
  /** A em edição começa do arquivo guardado; `null` enquanto ele não chega. */
  const [edited, setEdited] = useState<SkillTextInput | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [errors, setErrors] = useState<SkillTextErrors>({});
  const [busy, setBusy] = useState<"saving" | "removing" | null>(null);
  const [removing, setRemoving] = useState(false);
  const focusField = useRef<SkillTextField | null>(null);
  const alive = useRef(true);
  const backRef = useRef<HTMLButtonElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const descriptionRef = useRef<HTMLTextAreaElement>(null);
  const instructionsRef = useRef<HTMLTextAreaElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const removeRef = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);
  const ids = useId();
  const text = skill ? edited : draft;

  // biome-ignore lint/correctness/useExhaustiveDependencies: só na abertura, para o foco não fugir de quem escreve.
  useEffect(() => {
    alive.current = true;
    (skill ? backRef : nameRef).current?.focus({ preventScroll: true });
    return () => {
      alive.current = false;
    };
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` repete a leitura que falhou.
  useEffect(() => {
    if (!skill) return;
    let current = true;
    setFailed(false);
    readSkillFiles(skill.id).then(
      ({ files }) => current && setEdited(writtenText(skill, files)),
      () => current && setFailed(true),
    );
    return () => {
      current = false;
    };
  }, [skill, attempt]);

  // O campo recusado só existe fora do texto pronto: o foco espera ele voltar.
  useEffect(() => {
    const field = focusField.current;
    if (!field || ready) return;
    focusField.current = null;
    if (errors[field]) ({ name: nameRef, description: descriptionRef, instructions: instructionsRef })[field].current?.focus();
  }, [errors, ready]);

  // A pergunta de remover fica no pé da ficha: o foco no "Cancelar" a traz para a vista, e desistir o devolve ao botão.
  useEffect(() => {
    if (removing) cancelRef.current?.focus();
    else if (asked.current) removeRef.current?.focus();
    asked.current = removing;
  }, [removing]);

  /** Com a pergunta de remover aberta, o Escape fecha só ela: sair daqui perderia o que foi editado. */
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Escape" || !removing || ready || busyRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    setRemoving(false);
  }

  function change(field: SkillTextField, value: string) {
    if (!text) return;
    const next = { ...text, [field]: value };
    if (skill) setEdited(next);
    else onText(next);
    setErrors(({ [field]: _gone, ...rest }) => rest);
  }

  function fail(next: SkillTextErrors) {
    const field = SKILL_TEXT_FIELDS.find((entry) => next[entry]) ?? null;
    focusField.current = field;
    if (field) onReady(false);
    setErrors(next);
  }

  /** Uma gravação de cada vez, e a tela espera por ela. */
  async function run(kind: "saving" | "removing", action: () => Promise<void>, refused: (error: unknown) => SkillTextErrors) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(kind);
    setErrors({});
    try {
      await action();
    } catch (error) {
      if (alive.current) fail(refused(error));
    } finally {
      busyRef.current = false;
      if (alive.current) setBusy(null);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    // A tela está dentro do portal da ficha: sem isto o envio subiria até quem a abriu.
    event.stopPropagation();
    if (!text || busyRef.current) return;
    const problems = skillTextErrors(text, skill?.id ?? null, installed);
    if (Object.keys(problems).length > 0) return fail(problems);
    void run(
      "saving",
      async () => {
        const saved = await writeSkill(skill?.id ?? null, skillText(text));
        if (alive.current) onSaved(saved);
      },
      (error) => {
        const known = error instanceof ApiRequestError || error instanceof ApiError ? error : undefined;
        return known?.userText ? { form: known.userText } : skillTextRefusal(known?.code, text.name);
      },
    );
  }

  const remove = (gone: InstalledSkillDto) => run(
    "removing",
    async () => {
      await deleteSkill(gone.id);
      if (alive.current) onRemoved(gone);
    },
    (error) => ({ form: skillErrorText(error instanceof ApiRequestError || error instanceof ApiError ? error.code : undefined) }),
  );

  const describedBy = (field: SkillTextField, ...others: string[]) => [...others, ...(errors[field] ? [`${ids}-${field}-error`] : [])].join(" ") || undefined;
  const fieldError = (field: SkillTextField) => (errors[field] ? <p id={`${ids}-${field}-error`} className={form.error}>{errors[field]}</p> : null);

  function fields({ name, description, instructions }: SkillTextInput) {
    return (
      <>
        {skill ? <p className={form.note}>{TEXTS.editSkillHelp}</p> : null}
        <div>
          <label htmlFor={`${ids}-name`} className={form.label}>{TEXTS.name}</label>
          <div className={form.nameRow}>
            <input
              ref={nameRef}
              id={`${ids}-name`}
              type="text"
              className={cn(form.field, styles.mono)}
              value={name}
              onChange={(event) => change("name", event.target.value)}
              placeholder={TEXTS.skillNamePlaceholder}
              autoCapitalize="none"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              aria-invalid={errors.name ? true : undefined}
              aria-describedby={describedBy("name")}
            />
          </div>
          {fieldError("name")}
        </div>
        <div>
          <label htmlFor={`${ids}-description`} className={form.label}>{TEXTS.skillDescription}</label>
          <p id={`${ids}-description-help`} className={form.help}>{TEXTS.skillDescriptionHelp}</p>
          <textarea
            ref={descriptionRef}
            id={`${ids}-description`}
            rows={2}
            className={form.area}
            value={description}
            onChange={(event) => change("description", event.target.value)}
            placeholder={TEXTS.skillDescriptionPlaceholder}
            aria-invalid={errors.description ? true : undefined}
            aria-describedby={describedBy("description", `${ids}-description-help`)}
          />
          {fieldError("description")}
        </div>
        <div>
          <label htmlFor={`${ids}-instructions`} className={form.label}>{TEXTS.skillInstructions}</label>
          <p id={`${ids}-instructions-help`} className={form.help}>{TEXTS.skillInstructionsHelp}</p>
          <textarea
            ref={instructionsRef}
            id={`${ids}-instructions`}
            className={cn(form.area, styles.mono, styles.instructions)}
            value={instructions}
            onChange={(event) => change("instructions", event.target.value)}
            placeholder={TEXTS.skillInstructionsPlaceholder}
            spellCheck={false}
            aria-invalid={errors.instructions ? true : undefined}
            aria-describedby={describedBy("instructions", `${ids}-instructions-help`)}
          />
          {fieldError("instructions")}
        </div>
      </>
    );
  }

  return (
    <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={`${ids}-title`} tabIndex={-1} className={installer.panel} onKeyDown={onKeyDown}>
      <header className={installer.header}>
        <button ref={backRef} type="button" className={installer.back} aria-label={ready ? TEXTS.backToSkill : TEXTS.installClose} onClick={onClose}><ChevronLeft aria-hidden /></button>
        <h3 id={`${ids}-title`} className={cn(form.title, reader.title)}>{skill ? TEXTS.editSkill : TEXTS.createSkill}</h3>
        {ready || text?.instructions.trim() ? (
          <button type="button" className={reader.mode} onClick={() => onReady(!ready)}>{ready ? TEXTS.edit : TEXTS.readySkill}</button>
        ) : null}
      </header>
      <form className={styles.form} noValidate onSubmit={submit}>
        <div className={form.body}>
          {failed ? (
            <div role="alert">
              <p className={form.error}>{TEXTS.skillOpenFailed}</p>
              <button type="button" className={installer.action} onClick={() => setAttempt((turn) => turn + 1)}>{TEXTS.retry}</button>
            </div>
          ) : !text ? (
            <p role="status" className={form.note}>{TEXTS.filesLoading}</p>
          ) : ready ? (
            <div className={styles.ready}><RenderedFile text={skillFileText(skillText(text))} /></div>
          ) : (
            fields(text)
          )}
          {skill && !ready ? (
            removing ? (
              // biome-ignore lint/a11y/useSemanticElements: a pergunta e as duas respostas dela.
              <div role="group" aria-labelledby={`${ids}-remove`} className={cn(installer.confirm, styles.question)}>
                <p id={`${ids}-remove`} className={form.note}>{`${TEXTS.removeSkillTitle(skill.name)} ${TEXTS.removeSkillNote}`}</p>
                <button ref={cancelRef} type="button" className={installer.action} onClick={() => setRemoving(false)}>{TEXTS.cancel}</button>
                <button type="button" className={installer.action} data-destructive aria-disabled={busy !== null || undefined} onClick={() => void remove(skill)}>
                  {busy === "removing" ? TEXTS.removing : TEXTS.confirmRemove}
                </button>
              </div>
            ) : (
              <button ref={removeRef} type="button" className={form.remove} onClick={() => setRemoving(true)}>
                <Trash2 aria-hidden />
                {TEXTS.removeSkill}
              </button>
            )
          ) : null}
        </div>
        <div className={form.footer}>
          {errors.form ? <p className={form.error} role="alert">{errors.form}</p> : null}
          <button type="submit" className={form.primary} aria-disabled={busy !== null || !text || undefined}>
            {busy === "saving" ? (skill ? TEXTS.saving : TEXTS.creating) : skill ? TEXTS.submitEdit : TEXTS.createSkill}
          </button>
        </div>
      </form>
    </div>
  );
}
