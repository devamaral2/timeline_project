"use client";

import type { FreeUsageDto, MachineDto, ModelSelection } from "@repo/contracts";
import type { DefaultModelDto, ProviderDto, ProvidersDto } from "@repo/contracts/providers";
import { ChevronRight, Search, TriangleAlert, X } from "lucide-react";
import Link from "next/link";
import { type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BackLink, DetailMessage, DetailNav } from "@/components/detail/detail-parts";
import { AgentIcon } from "@/components/marks/agent-icon";
import { EmbeddedModelPicker } from "@/components/model-picker/embedded-model-picker";
import { useKeyboardViewport } from "@/components/shell/use-keyboard-viewport";
import { currentModelOptions, loadModelOptions, useModelSelection } from "@/lib/agent-chat/model-selection-store";
import { ApiError } from "@/lib/api/authed-fetch";
import { ApiRequestError } from "@/lib/api/client-request";
import { listMachines, removeMachine, requestMachineModel } from "@/lib/api/machines";
import { getDefaultModel, getFreeUsage, listProviders, setDefaultModel } from "@/lib/api/providers";
import { deleteVaultKey, saveVaultKey, VaultNotReadyError, VaultRateLimitError } from "@/lib/api/vault";
import { localWays, SERVICE_PROGRAM, servicesWithLocalProgram } from "@/lib/machines/machines";
import { COMPUTER_MODEL_TEXTS } from "@/lib/machines/model-texts";
import { COMPUTER_MODELS_ID, type ComputerModel, computerGroups, searchCount } from "@/lib/machines/models";
import { MACHINE_TEXTS } from "@/lib/machines/texts";
import { loadPersonAgents, usePersonAgentsState } from "@/lib/model-picker/person-agents-store";
import { allowedCompanies } from "@/lib/model-picker/rules";
import { MODELS_TEXTS as TEXTS } from "@/lib/models-and-agents/texts";
import { agentsSummary, currentModel, type KeyWay, modelName, offeredServices, pendingCheck, searchServices, type Service, serviceList, serviceNews } from "@/lib/models-and-agents/services";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { useReadOnly } from "@/lib/session/read-only-store";
import { vaultWaitLabel } from "@/lib/vault/labels";
import { ComputerModelsRow } from "./computer-models-row";
import { ConfirmRemoveDialog } from "./confirm-remove-dialog";
import { type MachinesState, MachinesSection } from "./machines-section";
import { RemoveKeyDialog } from "./remove-key-dialog";
import { type KeyFormState, ServiceRow } from "./service-row";
import styles from "./models-screen.module.css";

/** De quanto em quanto se relê enquanto alguma chave confere. */
const POLL_MS = 1000;
/** De quanto em quanto se relê os computadores: o "ligado" e o "visto há" mudam sozinhos. */
const MACHINES_POLL_MS = 30_000;
/** Enquanto um modelo baixa ou um pedido espera o computador, o estado muda mais depressa. */
const MACHINES_BUSY_POLL_MS = 10_000;

interface Data {
  catalog: ProvidersDto;
  chosen: DefaultModelDto;
  /** `null` quando não deu para ler: a página segue sem o saldo. */
  free: FreeUsageDto | null;
}

/** A linha aberta e a seção em que ela estava ao abrir. */
interface OpenRow {
  id: string;
  connected: boolean;
}

interface Removal {
  provider: ProviderDto;
  of: string;
  busy: boolean;
  failed: boolean;
}

interface MachineRemoval {
  machine: MachineDto;
  busy: boolean;
  failed: boolean;
}

/** A linha "Agentes" recebe o foco na volta da tela de agentes. */
let cameFromAgents = false;

const sessionExpired = (error: unknown) => error instanceof ApiError && error.status === 401;
const reloadOptions = () => loadModelOptions(true).then(() => undefined, () => undefined);
const focusService = (id: string) => document.querySelector<HTMLElement>(`[data-service="${CSS.escape(id)}"]`)?.focus();

/**
 * "Modelos e agentes" (spec #509): o modelo em uso, o saldo grátis, a entrada dos agentes, os serviços ligados, os que dá
 * para ligar e a busca no fundo. O valor de uma chave vive só no formulário onde foi colado.
 */
export function ModelsScreen({ userId }: { userId: string }) {
  const readOnly = useReadOnly();
  const [state, setState] = useState<"loading" | "ready" | "error" | "expired">("loading");
  const [data, setData] = useState<Data | null>(null);
  const [optionsRead, setOptionsRead] = useState(false);
  const { options } = useModelSelection();
  const agents = usePersonAgentsState();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<OpenRow | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [form, setForm] = useState<KeyFormState | null>(null);
  const [removal, setRemoval] = useState<Removal | null>(null);
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [modelFailed, setModelFailed] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [machines, setMachines] = useState<MachinesState>({ status: "loading" });
  const [machineRemoval, setMachineRemoval] = useState<MachineRemoval | null>(null);
  /** Os pedidos de baixar e parar a caminho (`computador|modelo`) e a falha do último de cada modelo. */
  const [sending, setSending] = useState<ReadonlySet<string>>(() => new Set());
  const [modelErrors, setModelErrors] = useState<Readonly<Record<string, string>>>({});
  const [now, setNow] = useState(() => new Date());

  const roundRef = useRef(0);
  const previousRef = useRef<Data | null>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const agentsRef = useRef<HTMLAnchorElement>(null);
  const changeRef = useRef<HTMLButtonElement>(null);

  const load = useCallback(async () => {
    const round = ++roundRef.current;
    try {
      // Ler o uso grátis é um extra: se falhar, a página segue sem o saldo.
      const [catalog, chosen, free] = await Promise.all([listProviders(), getDefaultModel(), getFreeUsage().catch(() => null)]);
      if (round !== roundRef.current) return;
      setData({ catalog, chosen, free });
      setState("ready");
    } catch (error) {
      if (round !== roundRef.current) return;
      if (sessionExpired(error)) return setState("expired");
      // Uma falha na releitura por trás mantém o que já está na tela.
      setState((current) => (current === "ready" ? current : "error"));
    }
  }, []);

  // Só a seção dos computadores mostra a falha: um erro aqui não derruba a página.
  const loadMachines = useCallback(async () => {
    try {
      const { machines: list } = await listMachines();
      setMachines({ status: "ready", machines: list });
      setNow(new Date());
    } catch (error) {
      if (sessionExpired(error)) return setState("expired");
      // Uma falha na releitura por trás mantém a lista que já está na tela.
      setMachines((current) => (current.status === "ready" ? current : { status: "error" }));
    }
  }, []);

  const refresh = useCallback(async () => {
    await Promise.all([load(), reloadOptions(), loadMachines()]);
  }, [load, loadMachines]);

  // Anuncia o que mudou entre duas leituras; uma chave resolvida muda também o padrão, o saldo e o que o chat oferece.
  useEffect(() => {
    const previous = previousRef.current;
    previousRef.current = data;
    if (!previous || !data) return;
    const news = serviceNews(serviceList(previous.catalog.providers, []), serviceList(data.catalog.providers, []));
    if (news.length === 0) return;
    setAnnouncement(news.join(" "));
    void refresh();
  }, [data, refresh]);

  useEffect(() => {
    if (readOnly) return;
    void load();
    void reloadOptions().then(() => setOptionsRead(true));
    void loadPersonAgents();
    void loadMachines();
  }, [load, loadMachines, readOnly]);

  const busyComputers = machines.status === "ready" && machines.machines.some((machine) =>
    machine.models.some((model) => model.state === "downloading" || model.request !== null));
  useEffect(() => {
    if (readOnly) return;
    const timer = window.setInterval(() => void loadMachines(), busyComputers ? MACHINES_BUSY_POLL_MS : MACHINES_POLL_MS);
    return () => window.clearInterval(timer);
  }, [busyComputers, loadMachines, readOnly]);

  usePullRefresh(refresh, !readOnly);

  const providers = data?.catalog.providers ?? [];
  const pending = Boolean(data?.catalog.ready) && pendingCheck(providers);
  useEffect(() => {
    if (readOnly || !pending) return;
    const timer = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [load, pending, readOnly]);

  // A chave do formulário aberto foi aceita: ele fecha.
  useEffect(() => {
    if (!form?.sent) return;
    const provider = data?.catalog.providers.find((entry) => entry.id === form.provider);
    if (provider && !provider.candidate && provider.current?.status === "valid") setForm(null);
  }, [data, form]);

  const computers = useMemo(() => (machines.status === "ready" ? machines.machines : []), [machines]);
  const locals = useMemo(() => servicesWithLocalProgram(computers), [computers]);
  const groups = useMemo(() => computerGroups(computers, now), [computers, now]);
  const services = useMemo(
    () => serviceList(data?.catalog.providers ?? [], locals, { groups, machines: computers.length }),
    [data, locals, groups, computers],
  );

  /** A linha aberta não muda de seção enquanto o formulário está aberto ou a chave confere. */
  function sectionOf(service: Service): boolean {
    const held = open?.id === service.id && (form !== null || pendingCheck([service.api, service.plan].filter((entry) => entry !== undefined)));
    return held ? open.connected : service.connected;
  }

  // A linha que mudou de seção é montada de novo: o foco que caiu volta para ela.
  const openService = services.find((service) => service.id === open?.id);
  const openSection = openService ? sectionOf(openService) : null;
  const lastSection = useRef<{ id: string; section: boolean } | null>(null);
  useEffect(() => {
    const last = lastSection.current;
    lastSection.current = open && openSection !== null ? { id: open.id, section: openSection } : null;
    if (!open || !last || last.id !== open.id || last.section === openSection) return;
    if (document.activeElement === document.body) focusService(open.id);
  }, [open, openSection]);

  const loaded = state === "ready" && data !== null && optionsRead;

  // Na volta da tela de agentes, o foco vai para a linha de onde se saiu.
  useEffect(() => {
    if (!loaded || !cameFromAgents) return;
    cameFromAgents = false;
    agentsRef.current?.focus();
  }, [loaded]);

  useKeyboardViewport(dockRef, loaded);

  function show(next: OpenRow | null) {
    setOpen(next);
    setForm(null);
    setRemoval(null);
  }

  function search(next: string) {
    setQuery(next);
    const results = searchServices(services, next);
    const only = results.length === 1 ? results[0] : undefined;
    show(only ? { id: only.id, connected: only.connected } : null);
  }

  function onSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape" && query) {
      event.preventDefault();
      search("");
    }
    if (event.key === "Enter") {
      const first = searchServices(services, query)[0];
      if (!first) return;
      event.preventDefault();
      if (open?.id !== first.id) show({ id: first.id, connected: first.connected });
      requestAnimationFrame(() => focusService(first.id));
    }
  }

  async function save(provider: ProviderDto, value: string): Promise<string | undefined> {
    setAnnouncement("");
    try {
      const entry = await saveVaultKey(provider.id, value);
      // O que acabou de ser gravado vale mais que uma releitura começada antes.
      roundRef.current += 1;
      setForm({ provider: provider.id, sent: true });
      update(provider.id, { current: entry.current, candidate: entry.candidate, connected: entry.current?.status === "valid" });
      return undefined;
    } catch (error) {
      if (sessionExpired(error)) {
        setState("expired");
        return undefined;
      }
      if (error instanceof VaultRateLimitError) return TEXTS.rateLimited(vaultWaitLabel(error.retryAfterSeconds));
      if (error instanceof VaultNotReadyError) {
        setData((current) => current && { ...current, catalog: { ...current.catalog, ready: false } });
        return TEXTS.notReadySave;
      }
      if (error instanceof ApiRequestError && error.kind === "invalid_input") return TEXTS.invalidKey;
      return TEXTS.saveFailed;
    }
  }

  function update(id: string, patch: Partial<ProviderDto>) {
    setData((current) => current && {
      ...current,
      catalog: {
        ...current.catalog,
        providers: current.catalog.providers.map((provider) => (provider.id === id ? { ...provider, ...patch } : provider)),
      },
    });
  }

  async function remove() {
    if (!removal) return;
    const { provider, of } = removal;
    setRemoval({ ...removal, busy: true, failed: false });
    try {
      await deleteVaultKey(provider.id);
      roundRef.current += 1;
      update(provider.id, { current: null, candidate: null, connected: false });
      setRemoval(null);
      setForm(null);
      setAnnouncement(TEXTS.removed(of));
      // O botão "Remover" saiu junto com a chave.
      const service = services.find((entry) => entry.api?.id === provider.id || entry.plan?.id === provider.id);
      if (service) requestAnimationFrame(() => focusService(service.id));
      void refresh();
    } catch (error) {
      if (sessionExpired(error)) setState("expired");
      else setRemoval({ provider, of, busy: false, failed: true });
    }
  }

  function cancelRemoval() {
    const id = removal?.provider.id;
    setRemoval(null);
    if (id) requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-remove="${CSS.escape(id)}"]`)?.focus());
  }

  async function changeModel(model: ModelSelection) {
    setSaving(true);
    setModelFailed(false);
    setAnnouncement("");
    try {
      const chosen = await setDefaultModel(model);
      roundRef.current += 1;
      setData((current) => current && { ...current, chosen });
      const published = data?.catalog.providers ?? [];
      const provider = published.find((entry) => entry.id === model.provider)?.name ?? model.provider;
      setAnnouncement(TEXTS.modelSaved(modelName(model, published, options?.companies ?? []), provider));
      void refresh();
    } catch (error) {
      if (sessionExpired(error)) setState("expired");
      else setModelFailed(true);
    } finally {
      setSaving(false);
    }
  }

  async function removeComputer() {
    if (!machineRemoval) return;
    const { machine } = machineRemoval;
    setMachineRemoval({ ...machineRemoval, busy: true, failed: false });
    try {
      await removeMachine(machine.id);
      setMachines((current) => current.status === "ready" ? { status: "ready", machines: current.machines.filter((entry) => entry.id !== machine.id) } : current);
      setMachineRemoval(null);
      setAnnouncement(MACHINE_TEXTS.removed(machine.name));
      // O botão saiu junto com a linha: o foco vai para o título da seção.
      requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-machines-title]")?.focus());
    } catch (error) {
      if (sessionExpired(error)) return setState("expired");
      // Já tinha saído (outra aba, ou a lista velha): a lista se corrige e não há o que repetir.
      if (error instanceof ApiRequestError && error.kind === "not_found") {
        setMachineRemoval(null);
        void loadMachines();
        return;
      }
      setMachineRemoval({ machine, busy: false, failed: true });
    }
  }

  /** Pede ao computador, de longe, que baixe um modelo ou pare o download. O computador o lê no próximo relato dele. */
  async function askComputer(model: ComputerModel, action: "download" | "stop") {
    setSending((current) => new Set(current).add(model.key));
    setModelErrors(({ [model.key]: _gone, ...rest }) => rest);
    setAnnouncement("");
    try {
      const { machine } = await requestMachineModel(model.machineId, model.id, action);
      setMachines((current) => current.status === "ready"
        ? { status: "ready", machines: current.machines.map((entry) => (entry.id === machine.id ? machine : entry)) }
        : current);
      setNow(new Date());
      setAnnouncement(action === "download" ? COMPUTER_MODEL_TEXTS.requested(model.name) : COMPUTER_MODEL_TEXTS.stopRequested(model.name));
      // O botão que pediu foi trocado (ou saiu): o foco fica no que o substituiu, ou na linha do modelo.
      requestAnimationFrame(() => {
        const key = CSS.escape(model.key);
        (document.querySelector<HTMLElement>(`[data-model-action="${key}"]`) ?? document.querySelector<HTMLElement>(`[data-model="${key}"]`))?.focus();
      });
    } catch (error) {
      if (sessionExpired(error)) return setState("expired");
      const refused = error instanceof ApiRequestError ? error : null;
      const gone = refused?.kind === "not_found";
      const tooBig = refused?.code === "model_does_not_fit";
      setModelErrors((current) => ({
        ...current,
        [model.key]: gone ? COMPUTER_MODEL_TEXTS.requestGone : tooBig ? COMPUTER_MODEL_TEXTS.requestDoesNotFit : COMPUTER_MODEL_TEXTS.requestFailed,
      }));
      // O computador mudou de lista (ou o modelo não cabe mais): a lista de agora é a que vale.
      if (gone || tooBig) void loadMachines();
    } finally {
      setSending((current) => {
        const next = new Set(current);
        next.delete(model.key);
        return next;
      });
    }
  }

  function cancelMachineRemoval() {
    const id = machineRemoval?.machine.id;
    setMachineRemoval(null);
    if (id) requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-remove-machine="${CSS.escape(id)}"]`)?.focus());
  }

  const spentNow = (() => {
    const unset = !data?.chosen.default || data.chosen.status === "unset";
    return unset && data?.free?.status === "limited" && data.free.remaining <= 0;
  })();

  const row = (service: Service) => service.computer ? (
    <ComputerModelsRow
      key={service.id}
      service={service}
      spent={spentNow}
      open={open?.id === service.id}
      query={query.trim()}
      sending={sending}
      errors={modelErrors}
      onToggle={() => {
        show(open?.id === service.id ? null : { id: service.id, connected: service.connected });
        requestAnimationFrame(() => focusService(service.id));
      }}
      onRequest={(model, action) => void askComputer(model, action)}
    />
  ) : (
    <ServiceRow
      key={service.id}
      service={service}
      localWays={SERVICE_PROGRAM[service.id] ? localWays(SERVICE_PROGRAM[service.id]!, computers) : []}
      now={now}
      open={open?.id === service.id}
      form={open?.id === service.id ? form : null}
      canSave={data?.catalog.ready ?? false}
      onToggle={() => {
        show(open?.id === service.id ? null : { id: service.id, connected: service.connected });
        // Fechar uma linha que mudou de seção não perde o foco.
        requestAnimationFrame(() => focusService(service.id));
      }}
      onOpenForm={(provider) => setForm({ provider, sent: false })}
      onCloseForm={() => setForm(null)}
      onSave={save}
      onRemove={(provider, way: KeyWay) =>
        setRemoval({ provider, of: way === "plan" ? TEXTS.planActionOf : service.of, busy: false, failed: false })}
    />
  );

  const searching = query.trim() !== "";
  const chosen = data?.chosen;
  const free = data?.free ?? null;
  const unset = !chosen?.default || chosen.status === "unset";
  const spent = unset && free?.status === "limited" && free.remaining <= 0;
  const pickable = options ? allowedCompanies(options.companies, "default").length > 0 : false;
  const card = (data ? currentModel(data.chosen, providers, free, options?.companies) : null)
    ?? (pickable ? { kind: "model" as const, name: TEXTS.noModel, note: TEXTS.noModelNote } : null);
  const offered = offeredServices(services.filter((service) => !sectionOf(service)), spent);
  const visible = showAll ? offered.all
    : offered.all.filter((service, index) => index < offered.shown || service.id === open?.id);
  const linked = services.filter(sectionOf);
  const results = searching ? searchServices(services, query) : [];
  // A contagem soma os modelos do computador que casaram, não a linha deles.
  const resultCount = results.reduce((sum, service) => sum + (service.computer ? (service.computer.groups.length === 0 ? 1 : searchCount(service.computer.groups, query)) : 1), 0);
  const receivers = agents.data?.agents.filter((agent) => agent.kind === "receiver") ?? [];
  const summary = agents.data ? agentsSummary(agents.data.agents) : agents.failed ? TEXTS.agentsFailed : TEXTS.agentsLoading;

  const change = pickable ? (
    <button ref={changeRef} type="button" className={styles.outline} aria-label={TEXTS.changeModel} aria-disabled={saving || undefined} onClick={() => { if (!saving) setPicking(true); }}>
      {saving ? TEXTS.changing : TEXTS.change}
    </button>
  ) : null;

  function body() {
    if (readOnly) return <DetailMessage>{TEXTS.visitor}</DetailMessage>;
    if (state === "expired") {
      return (
        <>
          <DetailMessage alert>{TEXTS.sessionExpired}</DetailMessage>
          <Link className={styles.signIn} href="/">{TEXTS.signInAgain}</Link>
        </>
      );
    }
    if (state === "error") {
      return (
        <>
          <DetailMessage alert>{TEXTS.loadFailed}</DetailMessage>
          <button type="button" className={styles.outline} onClick={() => { setState("loading"); void refresh(); }}>{TEXTS.retry}</button>
        </>
      );
    }
    if (!loaded) return <DetailMessage>{TEXTS.loading}</DetailMessage>;
    if (searching) {
      return results.length > 0
        ? <ul className={styles.results} aria-label={TEXTS.results}>{results.map(row)}</ul>
        : <p className={styles.none}>{TEXTS.noResults}</p>;
    }
    return (
      <>
        <header className={styles.header}>
          <h1 className={styles.title}>{TEXTS.title}</h1>
          <p className={styles.intro}>{TEXTS.intro}</p>
        </header>

        {data.catalog.ready ? null : <p className={styles.warning} role="alert">{TEXTS.notReady}</p>}

        {card?.kind === "warning" ? (
          <section className={styles.spent} aria-label={TEXTS.inUse}>
            <TriangleAlert aria-hidden />
            <span className={styles.cardTexts}>
              <span className={styles.model}>{card.title}</span>
              <span className={styles.note}>{card.text}</span>
            </span>
            {change}
          </section>
        ) : card ? (
          <section className={styles.card} aria-label={TEXTS.inUse}>
            <span className={styles.cardTexts}>
              <span className={styles.inUse}><span className={styles.dot} aria-hidden />{TEXTS.inUse}</span>
              <span className={styles.model}>{card.name}</span>
              <span className={styles.note}>{card.note}</span>
            </span>
            {change}
          </section>
        ) : null}
        {modelFailed ? <p className={styles.error} role="alert">{TEXTS.modelFailed}</p> : null}
        {free?.status === "limited" && free.remaining > 0 ? <p className={styles.free}>{TEXTS.freeLeft(free.remaining, free.limit)}</p> : null}

        <div className={styles.agentsBlock}>
          <Link
            ref={agentsRef}
            href={`/${userId}/agentes`}
            className={styles.agents}
            aria-label={TEXTS.agentsLabel(summary)}
            onClick={() => { cameFromAgents = true; }}
          >
            <span className={styles.plateSolid}><AgentIcon icon="router" size={22} /></span>
            <span className={styles.serviceTexts}>
              <span className={styles.name}>{TEXTS.agents}</span>
              <span className={styles.badges}>{summary}</span>
            </span>
            <span className={styles.agentIcons}>
              {receivers.slice(-4).map((agent) => <AgentIcon key={agent.id} icon={agent.icon} size={20} />)}
            </span>
            <ChevronRight className={styles.chevron} aria-hidden />
          </Link>
        </div>

        {data.catalog.published ? null : <p className={styles.warning}>{TEXTS.emptyCatalog}</p>}

        {linked.length > 0 ? (
          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>{TEXTS.connected}</h2>
            <ul className={styles.list} aria-label={TEXTS.connected}>{linked.map(row)}</ul>
          </section>
        ) : null}
        {visible.length > 0 ? (
          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>{TEXTS.toConnect}</h2>
            <ul className={styles.list} aria-label={TEXTS.toConnect}>{visible.map(row)}</ul>
            {!showAll && offered.all.length > visible.length ? (
              <button
                type="button"
                className={styles.showAll}
                onClick={() => {
                  const next = offered.all.find((service) => !visible.includes(service));
                  setShowAll(true);
                  // O botão sai: o foco vai para o primeiro serviço que apareceu.
                  if (next) requestAnimationFrame(() => focusService(next.id));
                }}
              >
                {TEXTS.showAll}
              </button>
            ) : null}
          </section>
        ) : null}

        <MachinesSection
          state={machines}
          now={now}
          removing={machineRemoval?.machine.id ?? null}
          onRemove={(machine) => setMachineRemoval({ machine, busy: false, failed: false })}
          onRetry={() => { setMachines({ status: "loading" }); void loadMachines(); }}
        />
      </>
    );
  }

  return (
    <main id="conteudo" className={styles.page} data-detail>
      <div className={styles.content} data-searching={searching || undefined}>
        <DetailNav label={TEXTS.navigation} back={<BackLink href={`/${userId}`} label={TEXTS.back} />} title={TEXTS.section} />
        {body()}
      </div>

      {loaded && !readOnly ? (
        <div ref={dockRef} className={styles.dock}>
          <div className={styles.search}>
            <Search aria-hidden />
            <input
              ref={searchRef}
              type="search"
              className={styles.searchInput}
              aria-label={TEXTS.search}
              placeholder={TEXTS.search}
              enterKeyHint="search"
              autoComplete="off"
              value={query}
              onChange={(event) => search(event.target.value)}
              onKeyDown={onSearchKeyDown}
            />
            {searching ? (
              <>
                <span className={styles.count} aria-hidden>{resultCount}</span>
                <button type="button" className={styles.clear} aria-label={TEXTS.clearSearch} onClick={() => { search(""); searchRef.current?.focus(); }}>
                  <X aria-hidden />
                </button>
              </>
            ) : null}
          </div>
        </div>
      ) : null}

      <p className={styles.srOnly} role="status" aria-live="polite">{announcement}</p>

      {machineRemoval ? (
        <ConfirmRemoveDialog
          texts={{
            title: MACHINE_TEXTS.removeQuestion(machineRemoval.machine.name),
            note: MACHINE_TEXTS.removeNote,
            confirm: MACHINE_TEXTS.confirmRemove,
            busy: MACHINE_TEXTS.removing,
            failed: MACHINE_TEXTS.removeFailed,
            cancel: TEXTS.cancel,
          }}
          busy={machineRemoval.busy}
          failed={machineRemoval.failed}
          onConfirm={() => void removeComputer()}
          onCancel={cancelMachineRemoval}
        />
      ) : null}

      {removal ? <RemoveKeyDialog of={removal.of} busy={removal.busy} failed={removal.failed} onConfirm={() => void remove()} onCancel={cancelRemoval} /> : null}

      {picking ? (
        <EmbeddedModelPicker
          target={{ key: "default", kind: "default", name: TEXTS.inUse, icon: "conversation" }}
          value={data?.chosen.default ?? null}
          onClose={(result) => {
            setPicking(false);
            requestAnimationFrame(() => changeRef.current?.focus());
            if (result?.model) return void changeModel(result.model);
            if (!result && !currentModelOptions()) setModelFailed(true);
          }}
        />
      ) : null}
    </main>
  );
}
