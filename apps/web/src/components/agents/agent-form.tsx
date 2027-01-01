"use client";

import { AgentIcon } from "@/components/marks/agent-icon";
import { BrandMark, companyMark, providerMark } from "@/components/marks/brand-mark";
import { EmbeddedModelPicker } from "@/components/model-picker/embedded-model-picker";
import { useKeyboardViewport } from "@/components/shell/use-keyboard-viewport";
import { currentModelOptions, useModelSelection } from "@/lib/agent-chat/model-selection-store";
import { ApiError } from "@/lib/api/authed-fetch";
import { ApiRequestError } from "@/lib/api/client-request";
import { createAgent, deleteAgent, rememberTarget, saveAgent, targetMemory } from "@/lib/model-picker/person-agents-store";
import {
  AGENT_FIELDS, agentDraft, type AgentDraft, type AgentErrors, type AgentField, agentPickerKind, createInput, draftErrors, limitName,
  modelSummary, NEW_DRAFT, refusal, updateInput, withTemplate,
} from "@/lib/person-agents/form";
import type { ReadingTarget } from "@/lib/person-agents/files";
import { featureTabs } from "@/lib/person-agents/features";
import { withInstalled } from "@/lib/person-agents/skills";
import { EMPTY_SKILL } from "@/lib/person-agents/written-skills";
import { AGENT_TEXTS as TEXTS, BEHIND_LIMITS, BEHIND_NOTES, ICON_LABELS, REMOVE_NOTES } from "@/lib/person-agents/texts";
import { type InstalledSkillDto, isCreatedSkill, PERSON_AGENT_ICONS, type PersonAgentDto, type PersonAgentsDto, type PersonAgentTemplateDto, type RemovedPersonAgentDto } from "@repo/contracts";
import { ChevronDown, ChevronRight, Link2, Trash2, X } from "lucide-react";
import { type FormEvent, type KeyboardEvent, type RefObject, useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AgentFeatures, AgentPermissions } from "./agent-features";
import { FeaturesPanel, type FeaturesView, featuresView } from "./features-panel";
import { FileReader } from "./file-reader";
import { SkillInstaller } from "./skill-installer";
import { SkillWriter } from "./skill-writer";
import styles from "./agent-form.module.css";

export interface AgentFormProps {
  /** O agente em edição; `null` cria um. Lido só na abertura: a ficha é um rascunho. */
  agent: PersonAgentDto | null;
  data: PersonAgentsDto;
  /** A ficha aberta de dentro do seletor não tem o bloco "Modelo": o seletor já é a escolha. */
  withModel?: boolean;
  /** Fechou sem salvar: nada muda. */
  onClose: () => void;
  onSaved: (agent: PersonAgentDto, created: boolean) => void;
  onRemoved: (agent: PersonAgentDto) => void;
}

/** O que a pessoa pede no seletor vale no rascunho desta abertura, e só chega ao agente quando a ficha é salva. */
let drafts = 0;

/** A ficha de um agente (spec #509): cria, edita e remove. */
export function AgentForm({ agent, data, withModel = true, onClose, onSaved, onRemoved }: AgentFormProps) {
  const [draft, setDraft] = useState<AgentDraft>(() => (agent ? agentDraft(agent) : NEW_DRAFT));
  const [draftKey] = useState(() => `agent-form:${++drafts}`);
  const [errors, setErrors] = useState<AgentErrors>({});
  const [icons, setIcons] = useState(false);
  const [drawn, setDrawn] = useState(0);
  const [picking, setPicking] = useState(false);
  const [confirming, setConfirming] = useState(false);
  /** O painel dos recursos, por cima da ficha; a instalação, o texto e os arquivos de uma skill abrem por cima dele. */
  const [features, setFeatures] = useState<FeaturesView | null>(null);
  const [installing, setInstalling] = useState(false);
  /** A skill que se escreve por cima da ficha: uma nova (`skill: null`) ou uma criada. `ready` é o texto pronto no lugar dos campos. */
  const [writing, setWriting] = useState<{ skill: InstalledSkillDto | null; ready: boolean } | null>(null);
  /** A skill nova que ficou pela metade: voltar para a ficha não a perde. */
  const [newSkill, setNewSkill] = useState(EMPTY_SKILL);
  const [skillNotice, setSkillNotice] = useState("");
  const [reading, setReading] = useState<ReadingTarget | null>(null);
  const [busy, setBusy] = useState<"saving" | "removing" | null>(null);
  const [removeFailed, setRemoveFailed] = useState(false);
  const controls = useModelSelection();
  const { load, options } = controls;
  const ids = useId();

  const overlayRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const confirmRef = useRef<HTMLDivElement>(null);
  const featuresRef = useRef<HTMLDivElement>(null);
  const installerRef = useRef<HTMLDivElement>(null);
  const readerRef = useRef<HTMLDivElement>(null);
  const writerRef = useRef<HTMLDivElement>(null);
  /** Quem abriu os arquivos ou o texto de uma skill recebe o foco de volta. */
  const opener = useRef<HTMLElement | null>(null);
  /** Para onde o foco volta quando a camada de cima fecha. */
  const returnTo = useRef<RefObject<HTMLElement | null> | null>(null);
  const installRef = useRef<HTMLButtonElement>(null);
  const createRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const removeRef = useRef<HTMLButtonElement>(null);
  const iconRef = useRef<HTMLButtonElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const whenRef = useRef<HTMLTextAreaElement>(null);
  const howRef = useRef<HTMLTextAreaElement>(null);
  const programRef = useRef<HTMLInputElement>(null);
  const modelRef = useRef<HTMLButtonElement>(null);
  const busyRef = useRef(false);
  const focusField = useRef<AgentField | null>(null);
  const confirmed = useRef(false);
  const alive = useRef(true);
  /** Quem salvou ou removeu diz onde o foco fica; descartando, ele volta a quem abriu a ficha. */
  const restore = useRef(true);

  useKeyboardViewport(overlayRef, true);

  useEffect(() => {
    if (withModel) void load();
  }, [withModel, load]);

  useEffect(() => {
    if (agent) rememberTarget(draftKey, targetMemory(agent.id));
  }, [agent, draftKey]);

  useEffect(() => {
    alive.current = true;
    const formOpener = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    sheetRef.current?.focus({ preventScroll: true });
    return () => {
      alive.current = false;
      document.body.style.overflow = overflow;
      if (restore.current) formOpener?.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const field = focusField.current;
    focusField.current = null;
    if (!field || !errors[field]) return;
    ({ name: nameRef, when: whenRef, how: howRef, program: programRef, model: modelRef, form: null })[field]?.current?.focus();
  }, [errors]);

  // A confirmação começa em "Cancelar" e, fechada, devolve o foco a "Remover agente".
  useEffect(() => {
    if (confirming) cancelRef.current?.focus();
    else if (confirmed.current) removeRef.current?.focus();
    confirmed.current = confirming;
  }, [confirming]);

  const pickerKind = agentPickerKind(draft.kind);
  const model = modelSummary(pickerKind, draft.model, options?.companies ?? []);
  const templates: readonly (PersonAgentTemplateDto | RemovedPersonAgentDto)[] = agent ? [] : [...data.removed, ...data.examples];

  function change(patch: Partial<AgentDraft>, field?: AgentField) {
    setDraft((current) => ({ ...current, ...patch }));
    if (field) setErrors(({ [field]: _gone, ...rest }) => rest);
  }

  function fail(next: AgentErrors) {
    focusField.current = AGENT_FIELDS.find((field) => next[field]) ?? null;
    // O campo do programa está no painel: a recusa o abre ali, no grupo do computador.
    if (focusField.current === "program") setFeatures(featuresView("tools", ["computer"]));
    setErrors(next);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    // A ficha é um portal: sem isto o envio subiria até um formulário de quem a abriu.
    event.stopPropagation();
    if (busyRef.current) return;
    const problems = draftErrors(draft, agent?.id ?? null, data.agents);
    if (Object.keys(problems).length > 0) return fail(problems);
    busyRef.current = true;
    setBusy("saving");
    setErrors({});
    try {
      const saved = agent ? await saveAgent(agent.id, updateInput(draft)) : await createAgent(createInput(draft));
      rememberTarget(saved.id, targetMemory(draftKey));
      if (!alive.current) return;
      restore.current = false;
      onSaved(saved, !agent);
    } catch (error) {
      const known = error instanceof ApiRequestError || error instanceof ApiError ? error : undefined;
      const at = refusal(known?.code);
      fail(at ? { [at.field]: at.text } : { form: known?.userText ?? TEXTS.saveFailed });
    } finally {
      busyRef.current = false;
      if (alive.current) setBusy(null);
    }
  }

  async function remove() {
    if (!agent || busyRef.current) return;
    busyRef.current = true;
    setBusy("removing");
    setRemoveFailed(false);
    try {
      await deleteAgent(agent.id);
      if (!alive.current) return;
      restore.current = false;
      onRemoved(agent);
    } catch {
      if (alive.current) setRemoveFailed(true);
    } finally {
      busyRef.current = false;
      if (alive.current) setBusy(null);
    }
  }

  function toggleIcons(open: boolean) {
    setIcons(open);
    if (!open) iconRef.current?.focus();
  }

  function read(target: ReadingTarget) {
    opener.current = document.activeElement as HTMLElement | null;
    setReading(target);
  }

  function write(id: string | null) {
    opener.current = document.activeElement as HTMLElement | null;
    setSkillNotice("");
    setWriting({ skill: data.skills.find((skill) => skill.id === id) ?? null, ready: false });
  }

  /** O painel volta para a ficha, com o foco na linha da aba que estava aberta. */
  const closeFeatures = useCallback(() => {
    const row = sheetRef.current?.querySelector<HTMLElement>(`[data-feature-tab="${features?.tab}"]`) ?? null;
    setFeatures(null);
    setSkillNotice("");
    returnTo.current = { current: row };
  }, [features?.tab]);

  /** A skill foi guardada ou removida: o painel volta e diz o que houve. O botão de quem a removeu já não existe. */
  function written(notice: string, focus: RefObject<HTMLElement | null>) {
    if (focus === createRef) setFeatures((current) => current && featuresView("skills", current.open));
    setWriting(null);
    setSkillNotice(notice);
    returnTo.current = focus;
  }

  // Só depois de a camada deixar de ser inerte o botão aceita o foco; antes disso o pedido se perde.
  // biome-ignore lint/correctness/useExhaustiveDependencies: o painel só conta ao abrir e fechar, não a cada letra da busca.
  useEffect(() => {
    if (installing || writing || reading) return;
    const target = returnTo.current;
    returnTo.current = null;
    if (!target) return;
    // Quem abriu a camada pode ter saído da lista, como uma skill que mudou de nome no meio de uma busca.
    if (target.current?.isConnected) target.current.focus();
    else (featuresRef.current ?? sheetRef.current)?.focus();
  }, [installing, writing, reading, features === null]);

  /** O Escape fecha só a camada de cima: a confirmação, os arquivos, o texto da skill, a instalação, a busca, o painel, a grade de ícones, a ficha. */
  const closeTopLayer = useCallback(() => {
    if (busyRef.current) return;
    if (confirming) setConfirming(false);
    else if (reading) {
      setReading(null);
      returnTo.current = opener;
    } else if (writing?.ready) {
      setWriting({ ...writing, ready: false });
    } else if (writing) {
      setWriting(null);
      returnTo.current = opener;
    } else if (installing) {
      setInstalling(false);
      returnTo.current = installRef;
    } else if (features && features.query !== "") {
      setFeatures({ ...features, query: "" });
    } else if (features) {
      closeFeatures();
    } else if (icons) {
      setIcons(false);
      iconRef.current?.focus();
    } else onClose();
  }, [confirming, reading, writing, installing, features, closeFeatures, icons, onClose]);

  // Com o foco perdido no corpo, o Escape ainda chega. Com o seletor por cima, quem responde é ele.
  useEffect(() => {
    if (picking) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.target !== document.body) return;
      event.preventDefault();
      closeTopLayer();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [picking, closeTopLayer]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    // A ficha é modal: o que se tecla nela não chega a quem está atrás.
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      closeTopLayer();
      return;
    }
    if (event.key !== "Tab") return;
    const layer = confirming ? confirmRef.current : reading ? readerRef.current : writing ? writerRef.current : installing ? installerRef.current : features ? featuresRef.current : sheetRef.current;
    const stops = [...(layer?.querySelectorAll<HTMLElement>("button, input, textarea, a[href]") ?? [])]
      .filter((element) => !(element instanceof HTMLInputElement && element.type === "radio" && !element.checked));
    const first = stops[0];
    const last = stops.at(-1);
    if (!first || !last) return;
    const at = document.activeElement;
    if (event.shiftKey && (at === first || at === layer)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && at === last) {
      event.preventDefault();
      first.focus();
    }
  }

  const describedBy = (field: AgentField, ...others: string[]) => [...others, ...(errors[field] ? [`${ids}-${field}-error`] : [])].join(" ") || undefined;
  const fieldError = (field: AgentField) => (errors[field] ? <p id={`${ids}-${field}-error`} className={styles.error}>{errors[field]}</p> : null);

  return createPortal(
    // Tocar no véu não fecha: o que foi escrito não se perde num toque fora.
    // biome-ignore lint/a11y/noStaticElementInteractions: o teclado do diálogo sobe até aqui.
    <div ref={overlayRef} className={styles.overlay} onKeyDown={onKeyDown}>
      <div ref={sheetRef} role="dialog" aria-modal="true" aria-labelledby={`${ids}-title`} tabIndex={-1} className={styles.sheet}>
        <form className={styles.form} noValidate onSubmit={(event) => void submit(event)} inert={confirming || features !== null || installing || writing !== null || reading !== null || undefined}>
          <span className={styles.handle} aria-hidden />
          <header className={styles.header}>
            <h2 id={`${ids}-title`} className={styles.title}>{agent ? TEXTS.editTitle : TEXTS.newTitle}</h2>
            <button type="button" className={styles.close} aria-label={TEXTS.close} aria-disabled={busy !== null || undefined} onClick={closeTopLayer}>
              <X aria-hidden />
            </button>
          </header>

          <div className={styles.body}>
            {agent ? null : templates.length === 0 ? null : (
              <div>
                <p className={styles.label}>{TEXTS.examples}</p>
                <div className={styles.templates}>
                  {templates.map((template) => (
                    <button
                      key={template.name}
                      type="button"
                      className={styles.template}
                      aria-pressed={draft.name === template.name}
                      onClick={() => {
                        change(withTemplate(draft, template, data.router.providers));
                        setErrors({});
                        setDrawn((turn) => turn + 1);
                      }}
                    >
                      <AgentIcon icon={template.icon} size={20} />
                      {template.name}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div>
              <label htmlFor={`${ids}-name`} className={styles.label}>{TEXTS.name}</label>
              <div className={styles.nameRow}>
                <button
                  ref={iconRef}
                  type="button"
                  className={styles.iconButton}
                  aria-label={TEXTS.changeIcon(ICON_LABELS[draft.icon])}
                  aria-expanded={icons}
                  onClick={() => toggleIcons(!icons)}
                >
                  <span key={drawn} className={styles.icon} data-draw={drawn > 0 || undefined}>
                    <AgentIcon icon={draft.icon} size={26} />
                  </span>
                  <ChevronDown className={styles.chevron} aria-hidden />
                </button>
                <input
                  ref={nameRef}
                  id={`${ids}-name`}
                  type="text"
                  className={styles.field}
                  value={draft.name}
                  onChange={(event) => change({ name: limitName(event.target.value) }, "name")}
                  placeholder={TEXTS.namePlaceholder}
                  autoComplete="off"
                  aria-invalid={errors.name ? true : undefined}
                  aria-describedby={describedBy("name")}
                />
              </div>
              {fieldError("name")}
              {icons ? (
                // biome-ignore lint/a11y/useSemanticElements: grade de botões, não um grupo de campos.
                <div role="group" aria-label={TEXTS.iconGroup} className={styles.icons}>
                  {PERSON_AGENT_ICONS.map((icon) => (
                    <button
                      key={icon}
                      type="button"
                      aria-label={ICON_LABELS[icon]}
                      aria-pressed={icon === draft.icon}
                      onClick={() => {
                        change({ icon });
                        setDrawn((turn) => turn + 1);
                        toggleIcons(false);
                      }}
                    >
                      <AgentIcon icon={icon} />
                    </button>
                  ))}
                </div>
              ) : null}
            </div>

            {draft.kind === "receiver" ? (
              <div>
                <label htmlFor={`${ids}-when`} className={styles.label}>{TEXTS.when}</label>
                <p id={`${ids}-when-help`} className={styles.help}>{TEXTS.whenHelp}</p>
                <textarea
                  ref={whenRef}
                  id={`${ids}-when`}
                  rows={2}
                  className={styles.area}
                  value={draft.when}
                  onChange={(event) => change({ when: event.target.value }, "when")}
                  placeholder={TEXTS.whenPlaceholder}
                  aria-invalid={errors.when ? true : undefined}
                  aria-describedby={describedBy("when", `${ids}-when-help`)}
                />
                {fieldError("when")}
              </div>
            ) : (
              <p className={styles.note}>{`${BEHIND_NOTES[draft.kind]} ${TEXTS.notChosen}`}</p>
            )}

            {draft.kind === "checker" ? null : (
              <div>
                <label htmlFor={`${ids}-how`} className={styles.label}>
                  {TEXTS.how} <span className={styles.optional}>{TEXTS.optional}</span>
                </label>
                <textarea
                  ref={howRef}
                  id={`${ids}-how`}
                  rows={2}
                  className={styles.area}
                  value={draft.how}
                  onChange={(event) => change({ how: event.target.value }, "how")}
                  placeholder={TEXTS.howPlaceholder}
                  aria-invalid={errors.how ? true : undefined}
                  aria-describedby={describedBy("how")}
                />
                {fieldError("how")}
              </div>
            )}

            {draft.kind === "receiver" ? (
              <fieldset className={styles.fieldset}>
                <legend className={styles.label}>{TEXTS.access}</legend>
                <AgentPermissions limits={draft} onChange={(limits) => change(limits)} />
                {draft.model?.provider === "claude_code" ? <p className={styles.warning}>{TEXTS.localClaude}</p> : null}
                <AgentFeatures
                  tabs={featureTabs(draft, data.skills)}
                  onOpen={(tab) => setFeatures(featuresView(tab))}
                  onReadAgent={() => read({ kind: "agent", access: draft.access, name: draft.name, how: draft.how })}
                />
              </fieldset>
            ) : (
              <div>
                <p className={styles.label}>{TEXTS.access}</p>
                <p className={styles.help}>{BEHIND_LIMITS[draft.kind]}</p>
              </div>
            )}

            {withModel ? (
              <div>
                <p className={styles.label}>{TEXTS.model}</p>
                <button
                  ref={modelRef}
                  type="button"
                  className={styles.model}
                  aria-label={TEXTS.changeModel(model.name)}
                  aria-describedby={describedBy("model")}
                  onClick={() => {
                    setErrors(({ model: _gone, ...rest }) => rest);
                    setPicking(true);
                  }}
                >
                  {model.logo ? (
                    <BrandMark mark={model.logo.company ? companyMark(model.logo.company) : providerMark(model.logo.provider)} size={20} />
                  ) : (
                    <Link2 className={styles.link} aria-hidden />
                  )}
                  <span className={styles.modelName}>{model.name}</span>
                  <span className={styles.via}>{model.via ? `· ${model.via}` : ""}</span>
                  <ChevronRight className={styles.go} aria-hidden />
                </button>
                {fieldError("model")}
              </div>
            ) : null}

            {agent ? (
              <button ref={removeRef} type="button" className={styles.remove} onClick={() => { setRemoveFailed(false); setConfirming(true); }}>
                <Trash2 aria-hidden />
                {TEXTS.remove}
              </button>
            ) : null}
          </div>

          <div className={styles.footer}>
            {errors.form ? <p className={styles.error} role="alert">{errors.form}</p> : null}
            {/* Sem `disabled`: o botão que tem o foco não o perde enquanto grava. */}
            <button type="submit" className={styles.primary} aria-disabled={busy !== null || undefined}>
              {busy === "saving" ? (agent ? TEXTS.saving : TEXTS.creating) : agent ? TEXTS.submitEdit : TEXTS.submitNew}
            </button>
          </div>
        </form>

        {features ? (
          <FeaturesPanel
            ref={featuresRef}
            agent={draft}
            view={features}
            onView={(view) => {
              setFeatures(view);
              setSkillNotice("");
            }}
            limits={draft}
            onChange={(limits) => change(limits)}
            skills={data.skills}
            onInstallSkill={() => {
              setSkillNotice("");
              setInstalling(true);
            }}
            onWriteSkill={write}
            skillNotice={skillNotice}
            onReadSkill={(id, name) => read({ kind: "skill", id, name })}
            installRef={installRef}
            createRef={createRef}
            error={errors.program}
            onError={(program) => setErrors(({ program: _gone, ...rest }) => (program ? { ...rest, program } : rest))}
            programRef={programRef}
            covered={installing || writing !== null || reading !== null}
            onClose={closeFeatures}
          />
        ) : null}

        {installing ? (
          <SkillInstaller
            ref={installerRef}
            access={draft.access}
            installed={data.skills.filter((skill) => !isCreatedSkill(skill))}
            onInstalled={(installation, before) => setDraft((current) => withInstalled(current, installation, before))}
            onClose={closeTopLayer}
          />
        ) : null}

        {writing ? (
          <SkillWriter
            ref={writerRef}
            skill={writing.skill}
            text={newSkill}
            onText={setNewSkill}
            installed={data.skills}
            ready={writing.ready}
            onReady={(ready) => setWriting((current) => current && { ...current, ready })}
            busyRef={busyRef}
            onSaved={(skill) => {
              if (writing.skill) return written(TEXTS.skillEdited(skill.name), opener);
              setNewSkill(EMPTY_SKILL);
              setDraft((current) => withInstalled(current, { skill, skippedFiles: 0 }, "new"));
              written(TEXTS.skillCreated(skill.name), createRef);
            }}
            onRemoved={(skill) => written(TEXTS.skillRemoved(skill.name), createRef)}
            onClose={closeTopLayer}
          />
        ) : null}

        {reading ? <FileReader ref={readerRef} target={reading} onClose={closeTopLayer} /> : null}

        {confirming && agent ? (
          <>
            <div className={styles.confirmVeil} aria-hidden />
            <div
              ref={confirmRef}
              role="alertdialog"
              aria-modal="true"
              aria-labelledby={`${ids}-remove-title`}
              aria-describedby={`${ids}-remove-note`}
              className={styles.confirm}
            >
              <h3 id={`${ids}-remove-title`} className={styles.confirmTitle}>{TEXTS.removeTitle(agent.name)}</h3>
              <p id={`${ids}-remove-note`} className={styles.confirmNote}>{REMOVE_NOTES[agent.kind]}</p>
              {removeFailed ? <p className={styles.error} role="alert">{TEXTS.removeFailed}</p> : null}
              <button type="button" className={styles.destructive} aria-disabled={busy !== null || undefined} onClick={() => void remove()}>
                {busy === "removing" ? TEXTS.removing : TEXTS.confirmRemove}
              </button>
              <button ref={cancelRef} type="button" className={styles.ghost} aria-disabled={busy !== null || undefined} onClick={closeTopLayer}>
                {TEXTS.cancel}
              </button>
            </div>
          </>
        ) : null}
      </div>

      {/* Fora do <form>: o Enter na busca do seletor não salva a ficha. */}
      {picking ? (
        <EmbeddedModelPicker
          target={{ key: draftKey, kind: pickerKind, name: draft.name.trim(), icon: draft.icon, origin: draft.origin }}
          value={draft.model}
          privateProviders={data.router.providers}
          staysOnPage
          onClose={(result) => {
            setPicking(false);
            if (result) change({ model: result.model, modelChanged: true }, "model");
            else if (!currentModelOptions()) setErrors((current) => ({ ...current, model: TEXTS.modelsUnavailable }));
          }}
        />
      ) : null}
    </div>,
    document.body,
  );
}
