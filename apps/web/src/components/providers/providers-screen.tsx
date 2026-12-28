"use client";

import type { MachineDto, MachineRequestAction } from "@repo/contracts";
import type { ProviderDto, ProvidersDto } from "@repo/contracts/providers";
import { Plus, Search, X } from "lucide-react";
import Link from "next/link";
import { type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BackLink, DetailMessage, DetailNav } from "@/components/detail/detail-parts";
import { useKeyboardViewport } from "@/components/shell/use-keyboard-viewport";
import { loadModelOptions, useModelSelection } from "@/lib/agent-chat/model-selection-store";
import { ApiError } from "@/lib/api/authed-fetch";
import { ApiRequestError } from "@/lib/api/client-request";
import { removeMachine } from "@/lib/api/machines";
import { createCustomProvider, listProviders, removeCustomProvider, updateCustomProvider } from "@/lib/api/providers";
import { deleteVaultKey, listVaultKeys, saveVaultKey, VaultNotReadyError } from "@/lib/api/vault";
import { claudeOnHost, localWays, SERVICE_PROGRAM, servicesWithLocalProgram } from "@/lib/machines/machines";
import { COMPUTER_MODEL_TEXTS } from "@/lib/machines/model-texts";
import { type ComputerModel, formatGb, isCatalogGroup, searchCount } from "@/lib/machines/models";
import { MACHINE_TEXTS } from "@/lib/machines/texts";
import { type CustomApiDraft, customApiInput, customApiProvider } from "@/lib/providers/custom";
import { CUSTOM_API_TEXTS } from "@/lib/providers/custom-texts";
import { customApiFailure } from "@/lib/providers/custom-failure";
import { useComputers } from "@/lib/machines/use-computers";
import { PROVIDERS_TEXTS as TEXTS } from "@/lib/providers/texts";
import { type KeyWay, pageTools, pendingCheck, searchServices, type Service, serviceList, serviceNews } from "@/lib/providers/services";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { useReadOnly } from "@/lib/session/read-only-store";
import { saveFailure } from "@/lib/vault/save-failure";
import { useForgetOnLeave } from "@/lib/vault/use-forget-on-leave";
import { ComputerModelsRow } from "./computer-models-row";
import { ConfirmRemoveDialog } from "./confirm-remove-dialog";
import { CustomApiForm } from "./custom-api-form";
import type { UnsavedKey } from "./key-form";
import { InstallDialog } from "./install-dialog";
import { MachinesSection } from "./machines-section";
import { RemoveKeyDialog } from "./remove-key-dialog";
import { ServiceRow } from "./service-row";
import styles from "./providers-screen.module.css";

/** De quanto em quanto se relê enquanto alguma chave confere. */
const POLL_MS = 1000;
/** O catálogo de modelos com as ferramentas dos agentes no fim: as duas listas têm chave no mesmo vault. */
type Data = ProvidersDto;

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

interface ApiRemoval {
  provider: ProviderDto;
  busy: boolean;
  failed: boolean;
}

/** O modelo pronto que a pessoa pediu para excluir, à espera da confirmação. */
interface ModelRemoval {
  model: ComputerModel;
  busy: boolean;
  failed: boolean;
}

const sessionExpired = (error: unknown) => error instanceof ApiError && error.status === 401;
const reloadOptions = () => loadModelOptions(true).then(() => undefined, () => undefined);
const focusSelector = (selector: string) => requestAnimationFrame(() => document.querySelector<HTMLElement>(selector)?.focus());
/** O botão que pediu foi trocado (ou saiu): o foco fica no que o substituiu, ou na linha do modelo. */
const focusModel = (key: string) => requestAnimationFrame(() => {
  const model = CSS.escape(key);
  (document.querySelector<HTMLElement>(`[data-model-action="${model}"]`) ?? document.querySelector<HTMLElement>(`[data-model="${model}"]`))?.focus();
});
const focusService = (id: string) => document.querySelector<HTMLElement>(`[data-service="${CSS.escape(id)}"]`)?.focus();

/**
 * "Provedores": o que a pessoa já ligou, todos os serviços que dá para ligar, os modelos do computador, as ferramentas dos agentes e
 * a busca no fundo. É aqui que ela salva, troca e remove as chaves (o Vault as mostra e remove; a do Composio fica em Conexões). O
 * valor de uma chave vive só no campo onde foi colado.
 */
export function ProvidersScreen({ userId }: { userId: string }) {
  const readOnly = useReadOnly();
  const [state, setState] = useState<"loading" | "ready" | "error" | "expired">("loading");
  const [data, setData] = useState<Data | null>(null);
  const [optionsRead, setOptionsRead] = useState(false);
  const { options } = useModelSelection();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<OpenRow | null>(null);
  /** O provedor da última chave enviada, até ela ser aceita. */
  const [sent, setSent] = useState<string | null>(null);
  const [removal, setRemoval] = useState<Removal | null>(null);
  /** O formulário aberto de uma API personalizada: `new` ao adicionar, o id ao editar. */
  const [apiForm, setApiForm] = useState<string | null>(null);
  const [apiRemoval, setApiRemoval] = useState<ApiRemoval | null>(null);
  /** A API foi cadastrada, mas a chave enviada junto não foi salva: fica aqui só até o campo da linha dela a receber de volta. */
  const [unsavedKey, setUnsavedKey] = useState<(UnsavedKey & { id: string }) | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const expire = useCallback(() => setState("expired"), []);
  const computers = useComputers({ enabled: !readOnly, onExpired: expire, announce: setAnnouncement });
  const { load: loadMachines, now } = computers;
  const [modelRemoval, setModelRemoval] = useState<ModelRemoval | null>(null);
  const [machineRemoval, setMachineRemoval] = useState<MachineRemoval | null>(null);

  const roundRef = useRef(0);
  const previousRef = useRef<Data | null>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const round = ++roundRef.current;
    try {
      const [catalog, vault] = await Promise.all([listProviders(), listVaultKeys()]);
      if (round !== roundRef.current) return;
      setData({ ...catalog, providers: [...catalog.providers, ...pageTools(vault.keys)] });
      setState("ready");
    } catch (error) {
      if (round !== roundRef.current) return;
      if (sessionExpired(error)) return setState("expired");
      // Uma falha na releitura por trás mantém o que já está na tela.
      setState((current) => (current === "ready" ? current : "error"));
    }
  }, []);

  const refresh = useCallback(async () => {
    await Promise.all([load(), reloadOptions(), loadMachines()]);
  }, [load, loadMachines]);

  // Anuncia o que mudou entre duas leituras; uma chave resolvida muda também o que o chat oferece.
  useEffect(() => {
    const previous = previousRef.current;
    previousRef.current = data;
    if (!previous || !data) return;
    const news = serviceNews(serviceList(previous.providers, []), serviceList(data.providers, []));
    if (news.length === 0) return;
    setAnnouncement(news.join(" "));
    void refresh();
  }, [data, refresh]);

  useEffect(() => {
    if (readOnly) return;
    void load();
    void reloadOptions().then(() => setOptionsRead(true));
    void loadMachines();
  }, [load, loadMachines, readOnly]);

  usePullRefresh(refresh, !readOnly);

  const providers = data?.providers ?? [];
  const pending = Boolean(data?.ready) && pendingCheck(providers);
  useEffect(() => {
    if (readOnly || !pending) return;
    const timer = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [load, pending, readOnly]);

  // A chave enviada foi aceita: a linha pode mudar de seção.
  useEffect(() => {
    if (!sent) return;
    const provider = data?.providers.find((entry) => entry.id === sent);
    if (provider && !provider.candidate && provider.current?.status === "valid") setSent(null);
  }, [data, sent]);

  const onHost = useMemo(() => claudeOnHost(options?.companies ?? []), [options]);
  const locals = useMemo(() => [...new Set([...servicesWithLocalProgram(computers.machines), ...(onHost ? ["anthropic"] : [])])], [computers.machines, onHost]);
  const services = useMemo(
    () => serviceList(data?.providers ?? [], locals, { groups: computers.groups, machines: computers.machines.length }),
    [data, locals, computers.groups, computers.machines],
  );

  /** A linha aberta não muda de seção enquanto a chave dela confere. */
  function sectionOf(service: Service): boolean {
    const held = open?.id === service.id && (sent !== null || pendingCheck([service.api, service.plan].filter((entry) => entry !== undefined)));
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

  useKeyboardViewport(dockRef, loaded);
  useForgetOnLeave(() => setUnsavedKey(null));

  function show(next: OpenRow | null) {
    setOpen(next);
    setSent(null);
    setRemoval(null);
    setApiForm(null);
    setUnsavedKey(null);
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
      setSent(provider.id);
      update(provider.id, { current: entry.current, candidate: entry.candidate, connected: entry.current?.status === "valid" });
      return undefined;
    } catch (error) {
      if (sessionExpired(error)) {
        setState("expired");
        return undefined;
      }
      if (error instanceof VaultNotReadyError) setData((current) => current && { ...current, ready: false });
      return saveFailure(error);
    }
  }

  /** Cadastra a API e, com a chave junto, a salva no vault com o id que voltou. O cadastro vale mesmo se a chave falhar. */
  async function createApi(draft: CustomApiDraft): Promise<string | undefined> {
    setAnnouncement("");
    try {
      const saved = await createCustomProvider({ ...customApiInput(draft), baseUrl: draft.baseUrl.trim() });
      const provider = customApiProvider(saved);
      roundRef.current += 1;
      setData((current) => current && { ...current, providers: [...current.providers, provider] });
      const key = draft.key.trim();
      const failed = key ? await save(provider, key) : undefined;
      setApiForm(null);
      setOpen({ id: provider.id, connected: false });
      setUnsavedKey(failed ? { id: provider.id, value: key, problem: failed, onTaken: () => setUnsavedKey(null) } : null);
      setAnnouncement(CUSTOM_API_TEXTS.added(provider.name));
      requestAnimationFrame(() => focusService(provider.id));
      if (!key) void load();
      return undefined;
    } catch (error) {
      if (!sessionExpired(error)) return customApiFailure(error);
      setState("expired");
      return undefined;
    }
  }

  async function updateApi(provider: ProviderDto, draft: CustomApiDraft): Promise<string | undefined> {
    setAnnouncement("");
    try {
      const saved = await updateCustomProvider(provider.id, customApiInput(draft));
      roundRef.current += 1;
      setData((current) => current && {
        ...current, providers: current.providers.map((entry) => (entry.id === provider.id ? customApiProvider(saved, entry) : entry)),
      });
      setApiForm(null);
      setAnnouncement(CUSTOM_API_TEXTS.saved(saved.name));
      focusSelector(`[data-edit-api="${CSS.escape(provider.id)}"]`);
      // Os modelos mudaram também no seletor, e a chave que não passava volta a ser conferida.
      void refresh();
      return undefined;
    } catch (error) {
      if (!sessionExpired(error)) return customApiFailure(error);
      setState("expired");
      return undefined;
    }
  }

  async function removeApi() {
    if (!apiRemoval) return;
    const { provider } = apiRemoval;
    setApiRemoval({ provider, busy: true, failed: false });
    try {
      await removeCustomProvider(provider.id);
    } catch (error) {
      if (sessionExpired(error)) return setState("expired");
      // Já tinha saído (outra aba): a lista se corrige do mesmo jeito.
      if (!(error instanceof ApiRequestError && error.kind === "not_found")) return setApiRemoval({ provider, busy: false, failed: true });
    }
    roundRef.current += 1;
    setData((current) => current && { ...current, providers: current.providers.filter((entry) => entry.id !== provider.id) });
    setApiRemoval(null);
    show(null);
    setAnnouncement(CUSTOM_API_TEXTS.removed(provider.name));
    // A linha saiu inteira: o foco vai para o botão de adicionar, ou para a busca, que esconde a seção.
    focusSelector('[data-add-api], input[type="search"]');
    void refresh();
  }

  function cancelApiRemoval() {
    const id = apiRemoval?.provider.id;
    setApiRemoval(null);
    if (id) focusSelector(`[data-remove-api="${CSS.escape(id)}"]`);
  }

  function update(id: string, patch: Partial<ProviderDto>) {
    setData((current) => current && {
      ...current,
      providers: current.providers.map((provider) => (provider.id === id ? { ...provider, ...patch } : provider)),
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
      setSent(null);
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

  async function removeComputer() {
    if (!machineRemoval) return;
    const { machine } = machineRemoval;
    setMachineRemoval({ ...machineRemoval, busy: true, failed: false });
    try {
      await removeMachine(machine.id);
      computers.forget(machine.id);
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

  /** Baixar sem computador nenhum instala o programa neste e baixa depois; excluir um modelo pronto pede confirmação. */
  async function askComputer(model: ComputerModel, action: MachineRequestAction) {
    if (isCatalogGroup(model)) return computers.openInstall({ id: model.id, name: model.name });
    if (action === "delete" && model.ready) return setModelRemoval({ model, busy: false, failed: false });
    if (await computers.ask(model.machineId, model, action)) focusModel(model.key);
  }

  async function removeModel() {
    if (!modelRemoval) return;
    const { model } = modelRemoval;
    setModelRemoval({ model, busy: true, failed: false });
    const sent = await computers.ask(model.machineId, model, "delete");
    setModelRemoval(sent ? null : { model, busy: false, failed: true });
    if (sent) focusModel(model.key);
  }

  function cancelModelRemoval() {
    const key = modelRemoval?.model.key;
    setModelRemoval(null);
    if (key) requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-model-discard="${CSS.escape(key)}"]`)?.focus());
  }

  function closeInstall() {
    computers.closeInstall();
    requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-install], [data-add-machine]")?.focus());
  }

  function cancelMachineRemoval() {
    const id = machineRemoval?.machine.id;
    setMachineRemoval(null);
    if (id) requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-remove-machine="${CSS.escape(id)}"]`)?.focus());
  }

  const row = (service: Service) => service.computer ? (
    <ComputerModelsRow
      key={service.id}
      service={service}
      open={open?.id === service.id}
      query={query.trim()}
      sending={computers.sending}
      errors={computers.errors}
      online={computers.online}
      targets={computers.targets}
      onToggle={() => {
        show(open?.id === service.id ? null : { id: service.id, connected: service.connected });
        requestAnimationFrame(() => focusService(service.id));
      }}
      onRequest={(model, action) => void askComputer(model, action)}
      onInstall={() => computers.openInstall(null)}
      onDownload={(machineId, model) => (machineId === null ? computers.openInstall(model) : void computers.ask(machineId, model, "download"))}
    />
  ) : (
    <ServiceRow
      key={service.id}
      service={service}
      localWays={SERVICE_PROGRAM[service.id] ? localWays(SERVICE_PROGRAM[service.id]!, computers.machines) : []}
      now={now}
      open={open?.id === service.id}
      onHost={onHost && service.id === "anthropic"}
      sent={open?.id === service.id ? sent : null}
      canSave={data?.ready ?? false}
      onToggle={() => {
        show(open?.id === service.id ? null : { id: service.id, connected: service.connected });
        // Fechar uma linha que mudou de seção não perde o foco.
        requestAnimationFrame(() => focusService(service.id));
      }}
      onSave={save}
      onRemove={(provider, way: KeyWay) =>
        setRemoval({ provider, of: way === "plan" ? TEXTS.planActionOf : service.of, busy: false, failed: false })}
      api={service.custom && service.api ? {
        editing: apiForm === service.id,
        unsavedKey: unsavedKey?.id === service.id ? unsavedKey : undefined,
        onEdit: (editing) => {
          setApiForm(editing ? service.id : null);
          if (!editing) focusSelector(`[data-edit-api="${CSS.escape(service.id)}"]`);
        },
        onSave: (draft) => updateApi(service.api!, draft),
        onRemove: () => setApiRemoval({ provider: service.api!, busy: false, failed: false }),
      } : undefined}
    />
  );

  const searching = query.trim() !== "";
  const linked = services.filter(sectionOf);
  const free = services.filter((service) => !sectionOf(service));
  // Os modelos do computador abrem "Para ligar": são os únicos sem chave nem conta.
  const toConnect = [...free.filter((service) => service.computer), ...free.filter((service) => !service.computer && !service.tool && !service.custom)];
  const customApis = free.filter((service) => service.custom);
  const tools = free.filter((service) => service.tool);
  const results = searching ? searchServices(services, query) : [];
  // A contagem soma os modelos do computador que casaram, não a linha deles.
  const resultCount = results.reduce((sum, service) => sum + (service.computer ? (service.computer.groups.length === 0 ? 1 : searchCount(service.computer.groups, query)) : 1), 0);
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

        {data.ready ? null : <p className={styles.warning} role="alert">{TEXTS.notReady}</p>}

        {data.published ? null : <p className={styles.warning}>{TEXTS.emptyCatalog}</p>}

        {linked.length > 0 ? (
          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>{TEXTS.connected}</h2>
            <ul className={styles.list} aria-label={TEXTS.connected}>{linked.map(row)}</ul>
          </section>
        ) : null}
        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>{TEXTS.toConnect}</h2>
          <ul className={styles.list} aria-label={TEXTS.toConnect}>{toConnect.map(row)}</ul>
        </section>
        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>{CUSTOM_API_TEXTS.section}</h2>
          {customApis.length > 0 ? <ul className={styles.list} aria-label={CUSTOM_API_TEXTS.section}>{customApis.map(row)}</ul> : null}
          {apiForm === "new" ? (
            <CustomApiForm
              canSaveKey={data.ready}
              onSubmit={createApi}
              onCancel={() => { setApiForm(null); focusSelector("[data-add-api]"); }}
            />
          ) : (
            <div className={styles.machinesNote}>
              <span>{CUSTOM_API_TEXTS.intro}</span>
              <button type="button" className={styles.outline} data-add-api onClick={() => { show(null); setApiForm("new"); }}>
                <Plus aria-hidden />{CUSTOM_API_TEXTS.add}
              </button>
            </div>
          )}
        </section>
        {tools.length > 0 ? (
          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>{TEXTS.tools}</h2>
            <ul className={styles.list} aria-label={TEXTS.tools}>{tools.map(row)}</ul>
          </section>
        ) : null}

        <MachinesSection
          state={computers.state}
          now={now}
          removing={machineRemoval?.machine.id ?? null}
          onRemove={(machine) => setMachineRemoval({ machine, busy: false, failed: false })}
          onRetry={computers.retry}
          onAdd={() => computers.openInstall(null)}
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

      {computers.install ? <InstallDialog wanted={computers.install.wanted?.name ?? null} again={computers.install.known.length > 0} onExpired={expire} onClose={closeInstall} /> : null}

      {modelRemoval ? (
        <ConfirmRemoveDialog
          texts={{
            title: COMPUTER_MODEL_TEXTS.deleteQuestion(modelRemoval.model.name),
            note: COMPUTER_MODEL_TEXTS.deleteNote(formatGb(modelRemoval.model.bytes), modelRemoval.model.machineName),
            confirm: COMPUTER_MODEL_TEXTS.deleteConfirm,
            busy: COMPUTER_MODEL_TEXTS.deleting,
            failed: COMPUTER_MODEL_TEXTS.deleteFailed,
            cancel: TEXTS.cancel,
          }}
          busy={modelRemoval.busy}
          failed={modelRemoval.failed}
          onConfirm={() => void removeModel()}
          onCancel={cancelModelRemoval}
        />
      ) : null}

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

      {apiRemoval ? (
        <ConfirmRemoveDialog
          texts={{
            title: CUSTOM_API_TEXTS.removeQuestion(apiRemoval.provider.name),
            note: CUSTOM_API_TEXTS.removeNote,
            confirm: CUSTOM_API_TEXTS.confirmRemove,
            busy: CUSTOM_API_TEXTS.removing,
            failed: CUSTOM_API_TEXTS.removeFailed,
            cancel: TEXTS.cancel,
          }}
          busy={apiRemoval.busy}
          failed={apiRemoval.failed}
          onConfirm={() => void removeApi()}
          onCancel={cancelApiRemoval}
        />
      ) : null}

      {removal ? <RemoveKeyDialog of={removal.of} busy={removal.busy} failed={removal.failed} onConfirm={() => void remove()} onCancel={cancelRemoval} /> : null}
    </main>
  );
}
