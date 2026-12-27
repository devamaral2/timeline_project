import { ApiError } from "@/lib/api/authed-fetch";
import { ApiRequestError } from "@/lib/api/client-request";
import { listAvailableSkills } from "@/lib/api/person-skills";
import { deleteSkill, installSkill } from "@/lib/model-picker/person-agents-store";
import { installNotice, skillAction, skillErrorText, skillWarnings } from "@/lib/person-agents/skills";
import { AGENT_TEXTS as TEXTS, SKILL_SOURCES } from "@/lib/person-agents/texts";
import {
  type AgentRole, type AvailableSkillDto, type AvailableSkillsDto, type InstalledSkillDto, MAX_SKILL_SOURCE, type SkillInstallationDto, type SkillState,
} from "@repo/contracts";
import { ArrowUpRight, ChevronLeft, Trash2 } from "lucide-react";
import { type FormEvent, type RefObject, useEffect, useId, useRef, useState } from "react";
import form from "./agent-form.module.css";
import styles from "./skill-installer.module.css";

export interface SkillInstallerProps {
  ref: RefObject<HTMLDivElement | null>;
  /** O acesso do agente aberto: diz se a skill que traz programas entra nele. */
  access: AgentRole;
  installed: readonly InstalledSkillDto[];
  /** `before` é o que a skill era antes: a atualizada não liga sozinha. */
  onInstalled: (installation: SkillInstallationDto, before: SkillState) => void;
  onClose: () => void;
}

const failureText = (error: unknown) => skillErrorText(error instanceof ApiRequestError || error instanceof ApiError ? error.code : undefined);

/** "Instalar skill" (ADR 0097), por cima da ficha: procura num repositório do GitHub, instala, atualiza e remove. */
export function SkillInstaller({ ref, access, installed, onInstalled, onClose }: SkillInstallerProps) {
  const [source, setSource] = useState("");
  const [found, setFound] = useState<AvailableSkillsDto | null>(null);
  /** O que está em andamento: a busca, ou a pasta ou o id da skill. */
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ at: string; text: string } | null>(null);
  const [notice, setNotice] = useState("");
  const [removing, setRemoving] = useState<string | null>(null);
  const busyRef = useRef(false);
  const alive = useRef(true);
  const sourceRef = useRef<HTMLInputElement>(null);
  const ids = useId();

  useEffect(() => {
    alive.current = true;
    sourceRef.current?.focus({ preventScroll: true });
    return () => {
      alive.current = false;
    };
  }, []);

  /** Uma coisa de cada vez; a falha aparece ao lado de quem a causou. */
  async function run(key: string, action: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(key);
    setError(null);
    setNotice("");
    try {
      await action();
    } catch (failure) {
      if (alive.current) setError({ at: key, text: failureText(failure) });
    } finally {
      busyRef.current = false;
      if (alive.current) setBusy(null);
    }
  }

  const search = (from: string) => run("search", async () => {
    setFound(null);
    const skills = await listAvailableSkills(from.trim());
    if (alive.current) setFound(skills);
  });

  function setState(matches: (skill: AvailableSkillDto) => boolean, state: SkillState) {
    setFound((current) => current && { ...current, skills: current.skills.map((entry) => (matches(entry) ? { ...entry, state } : entry)) });
  }

  const install = (skill: AvailableSkillDto) => run(skill.path, async () => {
    if (!found) return;
    const installation = await installSkill({ source: found.source, commit: found.commit, path: skill.path });
    if (!alive.current) return;
    setState((entry) => entry.path === skill.path, "installed");
    setNotice(installNotice(access, installation, skill.state));
    onInstalled(installation, skill.state);
  });

  const remove = (skill: InstalledSkillDto) => run(skill.id, async () => {
    await deleteSkill(skill.id);
    if (!alive.current) return;
    setRemoving(null);
    setState((entry) => found?.source === skill.source && entry.name === skill.name, "new");
    setNotice(TEXTS.skillRemoved(skill.name));
    sourceRef.current?.focus({ preventScroll: true });
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    void search(source);
  }

  const errorAt = (key: string) => (error?.at === key ? <p className={form.error} role="alert">{error.text}</p> : null);

  const texts = (skill: Omit<InstalledSkillDto, "id" | "source">) => (
    <div className={styles.texts}>
      <p className={styles.name}>{skill.name}</p>
      <p className={styles.description}>{skill.description}</p>
      {skillWarnings(skill).map((warning) => <p key={warning} className={styles.warning}>{warning}</p>)}
      <a className={styles.read} href={skill.url} target="_blank" rel="noreferrer" aria-label={TEXTS.readSkillLabel(skill.name)}>
        {TEXTS.readSkill}
        <ArrowUpRight aria-hidden />
      </a>
    </div>
  );

  return (
    <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={`${ids}-title`} tabIndex={-1} className={styles.panel}>
      <header className={styles.header}>
        <button type="button" className={styles.back} aria-label={TEXTS.installClose} onClick={onClose}><ChevronLeft aria-hidden /></button>
        <h3 id={`${ids}-title`} className={form.title}>{TEXTS.installTitle}</h3>
      </header>
      <p role="status" className={styles.notice}>{notice}</p>
      <div className={form.body}>
        <form noValidate onSubmit={submit}>
          <p className={form.note}>{TEXTS.installHelp}</p>
          <label htmlFor={`${ids}-source`} className={styles.label}>{TEXTS.skillSource}</label>
          <div className={styles.search}>
            <input
              ref={sourceRef}
              id={`${ids}-source`}
              type="text"
              inputMode="url"
              className={form.field}
              value={source}
              maxLength={MAX_SKILL_SOURCE}
              onChange={(event) => setSource(event.target.value)}
              placeholder={TEXTS.skillSourcePlaceholder}
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={error?.at === "search" || undefined}
            />
            <button type="submit" className={styles.action} aria-disabled={busy !== null || undefined}>{busy === "search" ? TEXTS.searchingSkills : TEXTS.searchSkills}</button>
          </div>
          {errorAt("search")}
          {found ? null : (
            // biome-ignore lint/a11y/useSemanticElements: atalhos, não um grupo de campos.
            <div role="group" aria-label={TEXTS.skillExamples} className={styles.examples}>
              {SKILL_SOURCES.map((example) => (
                <button
                  key={example}
                  type="button"
                  className={form.template}
                  onClick={() => {
                    setSource(example);
                    void search(example);
                  }}
                >
                  {example}
                </button>
              ))}
            </div>
          )}
        </form>

        {found ? (
          <section aria-labelledby={`${ids}-found`}>
            <h4 id={`${ids}-found`} className={form.label}>{TEXTS.availableSkills(found.source)}</h4>
            <ul className={styles.list}>
              {found.skills.map((skill) => {
                const action = skillAction(skill.state);
                return (
                  <li key={skill.path} className={styles.item}>
                    <div className={styles.row}>
                      {texts(skill)}
                      {action.installs ? (
                        <button
                          type="button"
                          className={styles.action}
                          aria-label={(skill.state === "update" ? TEXTS.updateSkillLabel : TEXTS.installLabel)(skill.name)}
                          aria-disabled={busy !== null || undefined}
                          onClick={() => void install(skill)}
                        >
                          {busy === skill.path ? TEXTS.installing : action.text}
                        </button>
                      ) : (
                        <span className={styles.state}>{action.text}</span>
                      )}
                    </div>
                    {errorAt(skill.path)}
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}

        {installed.length > 0 ? (
          <section aria-labelledby={`${ids}-installed`}>
            <h4 id={`${ids}-installed`} className={form.label}>{TEXTS.installedSkills}</h4>
            <ul className={styles.list}>
              {installed.map((skill) => (
                <li key={skill.id} className={styles.item}>
                  <div className={styles.row}>
                    {texts(skill)}
                    <button type="button" className={styles.trash} aria-label={TEXTS.removeSkillLabel(skill.name)} aria-expanded={removing === skill.id} onClick={() => setRemoving(removing === skill.id ? null : skill.id)}>
                      <Trash2 aria-hidden />
                    </button>
                  </div>
                  {removing === skill.id ? (
                    // biome-ignore lint/a11y/useSemanticElements: a pergunta e as duas respostas dela.
                    <div role="group" aria-labelledby={`${ids}-${skill.id}`} className={styles.confirm}>
                      <p id={`${ids}-${skill.id}`} className={form.note}>{TEXTS.removeSkillTitle(skill.name)}</p>
                      <button type="button" className={styles.action} onClick={() => setRemoving(null)}>{TEXTS.cancel}</button>
                      <button type="button" className={styles.action} data-destructive aria-disabled={busy !== null || undefined} onClick={() => void remove(skill)}>
                        {busy === skill.id ? TEXTS.removing : TEXTS.confirmRemove}
                      </button>
                    </div>
                  ) : null}
                  {errorAt(skill.id)}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </div>
  );
}
