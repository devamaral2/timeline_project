import { McpIcon, SkillIcon } from "@/components/ui/type-icons";
import { type AgentLimits, type FeatureTab, permissionItems, withPermissionItem } from "@/lib/person-agents/features";
import { AGENT_TEXTS as TEXTS, type FeatureTabKey } from "@/lib/person-agents/texts";
import { ChevronRight, FileText, type LucideIcon, Plus, SquareSlash, Toolbox } from "lucide-react";
import { type ReactNode, useId } from "react";
import styles from "./agent-features.module.css";

export const TAB_ICONS: Record<FeatureTabKey, LucideIcon> = { skills: SkillIcon, mcp: McpIcon, tools: Toolbox, commands: SquareSlash };

interface SwitchProps {
  label: string;
  hint: string;
  on: boolean;
  onChange: (on: boolean) => void;
  /** O nome é o que o agente usa (uma skill, um servidor, um comando), não um texto do app. */
  code?: boolean;
  /** Um texto que não é do app: corta na segunda linha. */
  long?: boolean;
  /** Os assuntos, sem o `#`. */
  tags?: readonly string[];
  /** De quem é, ou o que falta para valer, ao lado dos assuntos. */
  extra?: string | undefined;
}

/** O sinal diz o que o toque faz: menos tira o que está ligado, mais põe o que está de fora. */
export function Switch({ label, hint, on, onChange, code, long, tags = [], extra }: SwitchProps) {
  const id = useId();
  const meta = tags.length > 0 || extra !== undefined;
  return (
    <button type="button" role="switch" aria-checked={on} aria-labelledby={id} aria-describedby={meta ? `${id}-hint ${id}-meta` : `${id}-hint`} className={styles.item} onClick={() => onChange(!on)}>
      <span className={styles.texts}>
        <span id={id} className={styles.itemName} data-code={code || undefined}>{label}</span>
        <span id={`${id}-hint`} className={styles.itemHint} data-long={long || undefined}>{hint}</span>
        {meta ? (
          <span id={`${id}-meta`} className={styles.itemMeta}>
            {tags.length > 0 ? <span className={styles.itemTags}>{tags.map((tag) => `#${tag}`).join(" ")}</span> : null}
            {tags.length > 0 && extra ? " · " : null}
            {extra}
          </span>
        ) : null}
      </span>
      <Plus className={styles.sign} aria-hidden />
    </button>
  );
}

/** As cinco permissões do agente (ADR 0109): cada uma liga e desliga, de uma vez, os recursos dela. */
export function AgentPermissions({ limits, onChange }: { limits: AgentLimits; onChange: (limits: AgentLimits) => void }) {
  return (
    <div className={styles.permissions}>
      {permissionItems(limits).map(({ id, ...item }) => (
        <Switch key={id} {...item} onChange={(on) => onChange(withPermissionItem(limits, id, on))} />
      ))}
    </div>
  );
}

/** O que o agente usa, uma linha por tipo (ADR 0108): cada uma abre o painel na aba dela. Embaixo, as instruções que ele recebe. */
export function AgentFeatures({ tabs, onOpen, onReadAgent }: { tabs: readonly FeatureTab[]; onOpen: (tab: FeatureTabKey) => void; onReadAgent: () => void }) {
  return (
    <>
      <Section title={TEXTS.featuresTitle} hint={TEXTS.featuresHint}>
        {tabs.map(({ tab, title, count }) => {
          const Icon = TAB_ICONS[tab];
          return (
            <div key={tab} className={styles.group}>
              <button type="button" className={styles.head} data-feature-tab={tab} onClick={() => onOpen(tab)}>
                <Icon className={styles.kindIcon} aria-hidden />
                <span className={styles.name}>{title}</span>
                <span className={styles.count}>{count}</span>
                <ChevronRight className={styles.go} aria-hidden />
              </button>
            </div>
          );
        })}
      </Section>
      <Section title={TEXTS.instructionsTitle} hint={TEXTS.instructionsHint}>
        <button type="button" className={styles.head} onClick={onReadAgent}>
          <FileText className={styles.fileIcon} aria-hidden />
          <span className={styles.name}>{TEXTS.openAgentFile}</span>
          <ChevronRight className={styles.go} aria-hidden />
        </button>
      </Section>
    </>
  );
}

function Section({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={styles.section}>
      <h3 id={id} className={styles.sectionTitle}>{title}</h3>
      <p className={styles.sectionHint}>{hint}</p>
      <div className={styles.groups}>{children}</div>
    </section>
  );
}
