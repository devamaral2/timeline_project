import {
  type AgentLimits, type FeatureGroup, featureGroups, programError, programItems, showsPrograms, withAnyProgram, withItems, withProgram, withTypedProgram,
} from "@/lib/person-agents/features";
import { AGENT_TEXTS as TEXTS, GROUP_NOTES } from "@/lib/person-agents/texts";
import type { AgentFeatureGroup, InstalledSkillDto } from "@repo/contracts";
import { ChevronDown, Plus } from "lucide-react";
import { type KeyboardEvent, type RefObject, useId, useState } from "react";
import styles from "./agent-features.module.css";
import form from "./agent-form.module.css";

export interface AgentFeaturesProps {
  limits: AgentLimits;
  onChange: (limits: AgentLimits) => void;
  /** As skills que a pessoa instalou: cada uma é um interruptor a mais no grupo delas. */
  skills: readonly InstalledSkillDto[];
  onInstallSkill: () => void;
  installRef: RefObject<HTMLButtonElement | null>;
  /** O erro do programa escrito: abre o grupo do computador, onde o campo está. */
  error: string | undefined;
  onError: (error: string | undefined) => void;
  programRef: RefObject<HTMLInputElement | null>;
}

/** Os recursos que o acesso oferece, em grupos que abrem, com um interruptor para cada um (ADR 0096). */
export function AgentFeatures(props: AgentFeaturesProps) {
  const { limits, skills, error } = props;
  const [open, setOpen] = useState<readonly AgentFeatureGroup[]>([]);
  const toggle = (group: AgentFeatureGroup) => setOpen((current) => (current.includes(group) ? current.filter((entry) => entry !== group) : [...current, group]));
  return (
    <div className={styles.groups}>
      {featureGroups(limits, skills).map((entry) => (
        <Group key={entry.group} {...props} entry={entry} open={open.includes(entry.group) || (entry.group === "computer" && error !== undefined)} onToggle={() => toggle(entry.group)} />
      ))}
    </div>
  );
}

function Group({ entry, open, onToggle, ...props }: AgentFeaturesProps & { entry: FeatureGroup; open: boolean; onToggle: () => void }) {
  const { limits, onChange, onInstallSkill, installRef } = props;
  const { group, label, items, count, allOn } = entry;
  const ids = useId();
  const note = GROUP_NOTES[group];
  return (
    <div className={styles.group}>
      <button type="button" className={styles.head} aria-expanded={open} aria-controls={open ? `${ids}-items` : undefined} onClick={onToggle}>
        <span className={styles.name}>{label}</span>
        <span className={styles.count}>{count}</span>
        <ChevronDown className={styles.chevron} aria-hidden />
      </button>
      {open ? (
        // biome-ignore lint/a11y/useSemanticElements: interruptores, não um grupo de campos.
        <div id={`${ids}-items`} role="group" aria-label={label} className={styles.items}>
          {note ? <p className={styles.note}>{note}</p> : null}
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              role="switch"
              aria-checked={item.on}
              aria-labelledby={`${ids}-${item.id}`}
              aria-describedby={`${ids}-${item.id}-hint`}
              className={styles.item}
              onClick={() => onChange(withItems(limits, [item], !item.on))}
            >
              <span className={styles.texts}>
                <span id={`${ids}-${item.id}`} className={styles.itemName}>{item.label}</span>
                <span id={`${ids}-${item.id}-hint`} className={styles.itemHint} data-long={item.installed || undefined}>{item.hint}</span>
              </span>
              <span className={styles.track} aria-hidden><span className={styles.knob} /></span>
            </button>
          ))}
          {items.length > 1 ? (
            <button type="button" className={styles.all} onClick={() => onChange(withItems(limits, items, !allOn))}>
              {allOn ? TEXTS.turnAllOff : TEXTS.turnAllOn}
            </button>
          ) : null}
          {group === "skills" ? (
            <button ref={installRef} type="button" className={styles.install} onClick={onInstallSkill}>
              <Plus aria-hidden />
              {TEXTS.installSkill}
            </button>
          ) : null}
          {group === "computer" && showsPrograms(limits) ? <Programs {...props} /> : null}
        </div>
      ) : null}
    </div>
  );
}

function Programs({ limits, onChange, error, onError, programRef }: AgentFeaturesProps) {
  const ids = useId();
  const { programs, typedProgram } = limits;

  function add() {
    const problem = programError(limits);
    onError(problem);
    if (!problem) onChange(withTypedProgram(limits));
    programRef.current?.focus();
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    // O Enter acrescenta o programa; não salva a ficha.
    if (event.key !== "Enter") return;
    event.preventDefault();
    add();
  }

  return (
    <fieldset className={styles.programs}>
      <legend className={styles.itemName}>{TEXTS.programs}</legend>
      {[true, false].map((any) => (
        <label key={String(any)} className={styles.choice}>
          <input
            type="radio"
            name={`${ids}-programs`}
            checked={any === (programs === null)}
            onChange={() => {
              onError(undefined);
              onChange(withAnyProgram(limits, any));
            }}
          />
          {any ? TEXTS.anyProgram : TEXTS.chosenPrograms}
        </label>
      ))}
      {programs === null ? null : (
        <>
          <div className={styles.chips}>
            {programItems(programs).map(({ name, on }) => (
              <button key={name} type="button" className={styles.chip} aria-pressed={on} onClick={() => onChange(withProgram(limits, name, !on))}>
                {name}
              </button>
            ))}
          </div>
          {programs.length === 0 ? <p className={styles.note}>{TEXTS.noPrograms}</p> : null}
          <label htmlFor={`${ids}-program`} className={styles.addLabel}>{TEXTS.addProgram}</label>
          <div className={styles.add}>
            <input
              ref={programRef}
              id={`${ids}-program`}
              type="text"
              className={form.field}
              value={typedProgram}
              onChange={(event) => {
                onError(undefined);
                onChange({ ...limits, typedProgram: event.target.value });
              }}
              onKeyDown={onKeyDown}
              placeholder={TEXTS.programPlaceholder}
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${ids}-program-error` : undefined}
            />
            <button type="button" className={styles.addButton} onClick={add}>{TEXTS.add}</button>
          </div>
          {error ? <p id={`${ids}-program-error`} className={form.error}>{error}</p> : null}
          <p className={styles.note}>{TEXTS.programsHelp}</p>
        </>
      )}
    </fieldset>
  );
}
