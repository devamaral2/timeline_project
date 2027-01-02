import { AgentIcon } from "@/components/marks/agent-icon";
import { StatusPager } from "@/components/ui/status-tabs";
import {
  type AgentLimits, type FeatureGroup, type FeatureItem, featureTabs, isSearching, programError, programItems, searchFeatures, showsPrograms, taggedGroups, withAnyProgram, withItems, withProgram, withTypedProgram,
} from "@/lib/person-agents/features";
import { AGENT_TEXTS as TEXTS, CONDITION_TEXTS, type FeatureGroupKey, type FeatureTabKey } from "@/lib/person-agents/texts";
import type { InstalledSkillDto, PersonAgentIcon } from "@repo/contracts";
import { ChevronDown, ChevronLeft, Download, FolderOpen, PenLine, Plus, Search, X } from "lucide-react";
import { type KeyboardEvent, type ReactNode, type RefObject, useEffect, useId, useLayoutEffect, useRef } from "react";
import { Switch, TAB_ICONS } from "./agent-features";
import features from "./agent-features.module.css";
import form from "./agent-form.module.css";
import styles from "./features-panel.module.css";
import installer from "./skill-installer.module.css";

/** O que o painel mostra. Trocar de aba começa do alto, sem o assunto nem a busca da outra. */
export interface FeaturesView {
  tab: FeatureTabKey;
  tag: string | null;
  query: string;
  open: readonly FeatureGroupKey[];
}

export const featuresView = (tab: FeatureTabKey, open: readonly FeatureGroupKey[] = []): FeaturesView => ({ tab, tag: null, query: "", open });

export interface FeaturesPanelProps {
  ref: RefObject<HTMLDivElement | null>;
  agent: { icon: PersonAgentIcon; name: string };
  view: FeaturesView;
  onView: (view: FeaturesView) => void;
  limits: AgentLimits;
  onChange: (limits: AgentLimits) => void;
  /** As skills da pessoa: cada uma é um interruptor a mais. */
  skills: readonly InstalledSkillDto[];
  onInstallSkill: () => void;
  /** Sem id, escreve uma skill nova; com ele, abre uma criada para editar. */
  onWriteSkill: (id: string | null) => void;
  /** O que acabou de acontecer com uma skill criada. */
  skillNotice: string;
  /** Abre os arquivos de uma skill, pelo id do interruptor dela. */
  onReadSkill: (id: string, name: string) => void;
  installRef: RefObject<HTMLButtonElement | null>;
  createRef: RefObject<HTMLButtonElement | null>;
  /** O erro do programa escrito, no grupo do computador. */
  error: string | undefined;
  onError: (error: string | undefined) => void;
  programRef: RefObject<HTMLInputElement | null>;
  /** Há outra tela por cima. */
  covered: boolean;
  onClose: () => void;
}

/** Os recursos do agente um por um, por cima da ficha (ADR 0108): uma aba por tipo, os assuntos para filtrar e a busca em todas. */
export function FeaturesPanel(props: FeaturesPanelProps) {
  const { ref, agent, view, onView, limits, skills, skillNotice, covered, onClose } = props;
  const backRef = useRef<HTMLButtonElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const ids = useId();
  const tabs = featureTabs(limits, skills);
  const searching = isSearching(view.query);
  const found = searching ? searchFeatures(tabs, view.query) : [];
  const total = found.reduce((sum, { items }) => sum + items.length, 0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: só ao abrir. Aberto por uma recusa, o foco já foi ao campo do programa e fica lá.
  useEffect(() => {
    if (!ref.current?.contains(document.activeElement)) backRef.current?.focus({ preventScroll: true });
  }, []);

  // Outra lista começa do alto; ao abrir, quem manda na rolagem é o foco.
  const list = [view.tab, view.tag, view.query].join(" ");
  const shown = useRef(list);
  useLayoutEffect(() => {
    if (shown.current === list) return;
    shown.current = list;
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [list]);

  return (
    <div ref={ref} role="dialog" aria-modal="true" aria-label={TEXTS.access} tabIndex={-1} className={installer.panel} inert={covered || undefined}>
      <header className={installer.header}>
        <button ref={backRef} type="button" className={installer.back} aria-label={TEXTS.closeFeatures} onClick={onClose}><ChevronLeft aria-hidden /></button>
        <AgentIcon icon={agent.icon} size={22} />
        <h3 className={styles.agent}>{agent.name.trim() || TEXTS.newTitle}</h3>
      </header>
      <p role="status" className={installer.notice}>{skillNotice}</p>
      <div ref={bodyRef} className={styles.body}>
        <p role="status" className={styles.total}>{!searching ? "" : total > 0 ? TEXTS.results(String(total)) : TEXTS.noResults(view.query.trim())}</p>
        {searching && total === 0 ? <p className={features.sectionHint}>{TEXTS.noResultsHint}</p> : null}
        {searching ? found.map(({ tab, title, items }) => {
          const Icon = TAB_ICONS[tab];
          return (
            <section key={tab} aria-labelledby={`${ids}-${tab}`} className={styles.block}>
              <h4 id={`${ids}-${tab}`} className={styles.blockTitle}><Icon aria-hidden />{title}</h4>
              <div className={features.groups}>
                <div className={styles.rows}>{items.map((item) => <Row key={item.id} {...props} item={item} code={tab !== "tools"} skill={tab === "skills"} />)}</div>
              </div>
            </section>
          );
        }) : (
          <StatusPager
            label={TEXTS.access}
            idPrefix={ids}
            pinned
            tabs={tabs.map(({ tab, title, on, count }) => {
              const Icon = TAB_ICONS[tab];
              return { key: tab, name: title, icon: <Icon aria-hidden />, count: on, detail: count, color: "foreground" };
            })}
            value={view.tab}
            onChange={(tab) => onView(featuresView(tab, view.open))}
            renderPanel={(key) => {
              const entry = tabs.find(({ tab }) => tab === key);
              if (!entry) return null;
              // A aba vizinha, que aparece no meio do arrasto, ainda não tem assunto escolhido.
              const tag = key === view.tab ? view.tag : null;
              return (
                <div className={styles.tab}>
                  <p className={features.sectionHint}>{entry.hint}</p>
                  {entry.tags.length > 0 ? (
                    // biome-ignore lint/a11y/useSemanticElements: filtros, não um grupo de campos.
                    <div role="group" aria-label={TEXTS.tags} className={styles.tags}>
                      {entry.tags.map((name) => (
                        <button key={name} type="button" className={features.chip} aria-pressed={name === tag} onClick={() => onView({ ...view, tag: name === tag ? null : name })}>{`#${name}`}</button>
                      ))}
                    </div>
                  ) : null}
                  {tag !== null ? <Groups {...props} groups={taggedGroups(entry.groups, tag)} tagged /> : key === "skills" ? (
                    <>
                      <OwnSkills {...props} items={entry.groups.find(({ group }) => group === "skills.own")?.items ?? []} />
                      <Block title={TEXTS.appSkills}><Groups {...props} groups={entry.groups.filter(({ group }) => group !== "skills.own")} /></Block>
                    </>
                  ) : <Groups {...props} groups={entry.groups} />}
                </div>
              );
            }}
          />
        )}
      </div>
      <div className={styles.dock}>
        <div className={styles.search}>
          <Search aria-hidden />
          <input
            ref={searchRef}
            type="search"
            className={styles.query}
            value={view.query}
            onChange={(event) => onView({ ...view, query: event.target.value })}
            aria-label={TEXTS.searchFeatures}
            placeholder={TEXTS.searchFeatures}
            autoCapitalize="none"
            autoComplete="off"
            enterKeyHint="search"
            spellCheck={false}
          />
          {view.query === "" ? null : (
            <button
              type="button"
              className={styles.clear}
              aria-label={TEXTS.clearSearch}
              onClick={() => {
                onView({ ...view, query: "" });
                searchRef.current?.focus();
              }}
            >
              <X aria-hidden />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={styles.block}>
      <h4 id={id} className={styles.blockTitle}>{title}</h4>
      {children}
    </section>
  );
}

/** As skills da pessoa, sempre à vista, com o que as cria e instala. */
function OwnSkills({ items, ...props }: FeaturesPanelProps & { items: readonly FeatureItem[] }) {
  const { onInstallSkill, onWriteSkill, installRef, createRef } = props;
  return (
    <Block title={TEXTS.ownSkills}>
      <div className={features.groups}>
        {items.length > 0 ? <div className={styles.rows}>{items.map((item) => <Row key={item.id} {...props} item={item} code skill />)}</div> : null}
        <div className={styles.more} data-below={items.length > 0 || undefined}>
          <button ref={createRef} type="button" className={features.install} onClick={() => onWriteSkill(null)}>
            <Plus aria-hidden />
            {TEXTS.createSkill}
          </button>
          <button ref={installRef} type="button" className={features.install} onClick={onInstallSkill}>
            <Download aria-hidden />
            {TEXTS.installSkill}
          </button>
        </div>
      </div>
    </Block>
  );
}

/** Um cartão com um grupo por linha, que abre nos recursos dele. Sozinho, o grupo já vem aberto; com um assunto escolhido, todos. */
function Groups({ groups, tagged = false, ...props }: FeaturesPanelProps & { groups: readonly FeatureGroup[]; tagged?: boolean }) {
  const { view, onView } = props;
  const toggle = (group: FeatureGroupKey) => onView({ ...view, open: view.open.includes(group) ? view.open.filter((entry) => entry !== group) : [...view.open, group] });
  return (
    <div className={features.groups}>
      {groups.map((entry) => (
        <Group
          key={entry.group}
          {...props}
          entry={entry}
          head={tagged ? "title" : groups.length > 1 ? "toggle" : null}
          open={tagged || groups.length === 1 || view.open.includes(entry.group)}
          onToggle={() => toggle(entry.group)}
        />
      ))}
    </div>
  );
}

function Group({ entry, head, open, onToggle, ...props }: FeaturesPanelProps & { entry: FeatureGroup; head: "toggle" | "title" | null; open: boolean; onToggle: () => void }) {
  const { limits, onChange } = props;
  const { group, label, items, count, allOn } = entry;
  const ids = useId();
  const title = (
    <>
      <span className={features.name}>{label}</span>
      <span className={features.count}>{count}</span>
    </>
  );
  const skill = group.startsWith("skills.");
  return (
    <div className={features.group}>
      {head === "toggle" ? (
        <button type="button" className={features.head} aria-expanded={open} aria-controls={open ? `${ids}-items` : undefined} onClick={onToggle}>
          {title}
          <ChevronDown className={features.chevron} aria-hidden />
        </button>
      ) : head === "title" ? <p className={styles.head}>{title}</p> : null}
      {open ? (
        // biome-ignore lint/a11y/useSemanticElements: interruptores, não um grupo de campos.
        <div id={`${ids}-items`} role="group" aria-label={label} className={features.items} data-alone={head === null || undefined}>
          {items.map((item) => <Row key={item.id} {...props} item={item} code={skill || group === "mcp" || group === "commands"} skill={skill} />)}
          {items.length > 1 ? (
            <button type="button" className={features.all} onClick={() => onChange(withItems(limits, items, !allOn))}>
              {allOn ? TEXTS.turnAllOff : TEXTS.turnAllOn}
            </button>
          ) : null}
          {group === "computer" && head !== "title" && showsPrograms(limits) ? <Programs {...props} /> : null}
        </div>
      ) : null}
    </div>
  );
}

/** Um recurso e, numa skill, o botão que mostra os arquivos dela ou a abre para editar. */
function Row({ item, code, skill, limits, onChange, onWriteSkill, onReadSkill }: FeaturesPanelProps & { item: FeatureItem; code: boolean; skill: boolean }) {
  const created = item.installed && item.created;
  return (
    <div className={features.row}>
      <Switch
        label={item.label}
        hint={item.hint}
        on={item.on}
        code={code}
        long={skill}
        tags={item.tags}
        extra={created ? TEXTS.createdSkill : item.condition ? CONDITION_TEXTS[item.condition] : undefined}
        onChange={(on) => onChange(withItems(limits, [item], on))}
      />
      {created ? (
        <button type="button" className={features.files} aria-label={TEXTS.editSkillLabel(item.label)} title={TEXTS.editSkillLabel(item.label)} onClick={() => onWriteSkill(item.id)}>
          <PenLine aria-hidden />
        </button>
      ) : skill ? (
        <button type="button" className={features.files} aria-label={TEXTS.readSkillFiles(item.label)} title={TEXTS.readSkillFiles(item.label)} onClick={() => onReadSkill(item.id, item.label)}>
          <FolderOpen aria-hidden />
        </button>
      ) : null}
    </div>
  );
}

function Programs({ limits, onChange, error, onError, programRef }: FeaturesPanelProps) {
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
    <fieldset className={features.programs}>
      <legend className={features.itemName}>{TEXTS.programs}</legend>
      {[true, false].map((any) => (
        <label key={String(any)} className={features.choice}>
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
          <div className={features.chips}>
            {programItems(programs).map(({ name, on }) => (
              <button key={name} type="button" className={features.chip} aria-pressed={on} onClick={() => onChange(withProgram(limits, name, !on))}>
                {name}
              </button>
            ))}
          </div>
          {programs.length === 0 ? <p className={features.note}>{TEXTS.noPrograms}</p> : null}
          <label htmlFor={`${ids}-program`} className={features.addLabel}>{TEXTS.addProgram}</label>
          <div className={features.add}>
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
            <button type="button" className={features.addButton} onClick={add}>{TEXTS.add}</button>
          </div>
          {error ? <p id={`${ids}-program-error`} className={form.error}>{error}</p> : null}
          <p className={features.note}>{TEXTS.programsHelp}</p>
        </>
      )}
    </fieldset>
  );
}
