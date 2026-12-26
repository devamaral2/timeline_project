import { EFFORT_LABELS } from "@/lib/agent-chat/model-selection";
import type { EffortControl, PickerSwitch, PickerSwitchId } from "@/lib/model-picker/rules";
import { PICKER_TEXTS as TEXTS } from "@/lib/model-picker/texts";
import type { ModelEffort } from "@repo/contracts";
import type { CSSProperties } from "react";
import styles from "./effort-panel.module.css";

/** O pé da folha: o esforço (degraus, "Pensar antes de responder" ou a frase fixa) e as chaves que a conexão tem. */
export function EffortPanel({ control, switches, onLevel, onThink, onSwitch }: {
  control: EffortControl;
  switches: readonly PickerSwitch[];
  onLevel: (effort: ModelEffort) => void;
  onThink: (on: boolean) => void;
  onSwitch: (id: PickerSwitchId, on: boolean) => void;
}) {
  return (
    <div className={styles.panel}>
      {control.kind === "text" && control.text ? <p className={styles.text}>{control.text}</p> : null}
      {control.kind === "steps" ? (
        // biome-ignore lint/a11y/useSemanticElements: o fieldset não deixa o rótulo na linha dos degraus.
        <div role="group" className={styles.effort} aria-label={TEXTS.effort}>
          <span className={styles.label} aria-hidden>{TEXTS.effort}</span>
          <div className={styles.steps} data-many={control.levels.length > 6}>
            {control.levels.map((level, index) => (
              <button
                key={level}
                type="button"
                className={styles.step}
                style={{ "--height": `${6 + (22 * index) / (control.levels.length - 1)}px` } as CSSProperties}
                data-level={level}
                data-filled={index <= control.levels.indexOf(control.chosen)}
                aria-pressed={level === control.chosen}
                onClick={() => onLevel(level)}
              >
                <span className={styles.bar} aria-hidden />
                <span className={styles.stepLabel}>{EFFORT_LABELS[level]}</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {control.kind === "think" ? <Switch label={TEXTS.think} hint={TEXTS.thinkHint} on={control.on} onChange={onThink} /> : null}
      {switches.map((item) => <Switch key={item.id} label={item.label} hint={item.hint} on={item.on} onChange={(on) => onSwitch(item.id, on)} />)}
    </div>
  );
}

function Switch({ label, hint, on, onChange }: { label: string; hint: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" className={styles.switch} aria-checked={on} aria-label={label} aria-description={hint} onClick={() => onChange(!on)}>
      <span className={styles.switchName}>{label}</span>
      <span className={styles.hint}>{hint}</span>
      <span className={styles.track} aria-hidden><span className={styles.knob} /></span>
    </button>
  );
}
