"use client";

import type { FreeUsageDto, ModelEffort } from "@repo/contracts";
import {
  VAULT_KEY_MAX_LENGTH,
  VAULT_KEY_MIN_LENGTH,
  type VaultEntryDto,
} from "@repo/contracts/vault";
import type {
  DefaultModelDto,
  ProviderDto,
  ProvidersDto,
  RouterModelDto,
} from "@repo/contracts/providers";
import { Search } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { BackLink, DetailFrame, DetailHeading, DetailMessage, DetailNav, DetailSection, detailIcon } from "@/components/detail/detail-parts";
import { ApiError } from "@/lib/api/authed-fetch";
import { ApiRequestError } from "@/lib/api/client-request";
import {
  clearRouterModel,
  getDefaultModel,
  getFreeUsage,
  getRouterModel,
  listProviders,
  setDefaultModel,
  setRouterModel,
} from "@/lib/api/providers";
import { deleteVaultKey, saveVaultKey, VaultNotReadyError, VaultRateLimitError } from "@/lib/api/vault";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import {
  defaultModelBadge,
  defaultModelStatusTone,
  defaultStatusText,
  effortOptions,
  filterProviders,
  preferredEffort,
  providerKeyStatusLabel,
  providerKeyStatusTone,
  providerModelKey,
  providerPending,
  providerStatusAnnouncements,
  PROVIDERS_POLL_INTERVAL_MS,
  providerWaitLabel,
  routerModelBadge,
  routerModelStatusTone,
  routerStatusText,
  usableModels,
  type UsableModel,
} from "@/lib/providers/labels";
import { FREE_USAGE_TEXTS, freeUsageView } from "@/lib/providers/free-usage";
import { PROVIDERS_TEXTS as TEXTS } from "@/lib/providers/texts";
import { useReadOnly } from "@/lib/session/read-only-store";
import styles from "./providers.module.css";

type LoadState = "loading" | "ready" | "error" | "expired";

interface Busy {
  kind: "save" | "delete";
  id: string;
}

type ChoiceBusy = "default" | "router" | "clear" | null;

const sessionExpired = (error: unknown) => error instanceof ApiError && error.status === 401;

/** A chave digitada segue as mesmas regras da tela do Vault (e do contrato): ASCII visivel, de 8 a 4096 caracteres. */
function keyProblem(value: string, providerName: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) return TEXTS.keyRequired(providerName);
  if (trimmed.length < VAULT_KEY_MIN_LENGTH || trimmed.length > VAULT_KEY_MAX_LENGTH || !/^[\x21-\x7e]+$/.test(trimmed)) {
    return TEXTS.invalidKey;
  }
  return undefined;
}

function modelsByProvider(models: readonly UsableModel[]): { provider: string; providerName: string; models: UsableModel[] }[] {
  const groups = new Map<string, { provider: string; providerName: string; models: UsableModel[] }>();
  for (const model of models) {
    const group = groups.get(model.provider) ?? { provider: model.provider, providerName: model.providerName, models: [] };
    group.models.push(model);
    groups.set(model.provider, group);
  }
  return [...groups.values()];
}

/**
 * "Provedores" (Configurações > Provedores, spec #434, ticket #482): a pessoa ve e busca os provedores, liga os que
 * quiser colando a chave (guardada no Vault), escolhe o modelo padrao e o esforco, e o modelo do roteador. A lista de
 * modelos oferece so os provedores ligados; o valor da chave vive so no estado do campo e e limpo depois do envio.
 */
export function ProvidersScreen({ userId }: { userId: string }) {
  const readOnly = useReadOnly();
  const [state, setState] = useState<LoadState>("loading");
  const [catalog, setCatalog] = useState<ProvidersDto | null>(null);
  const [defaultModel, setDefaultModelState] = useState<DefaultModelDto | null>(null);
  const [routerModel, setRouterModelState] = useState<RouterModelDto | null>(null);
  /** O uso grátis (spec #436); `null` quando não deu para ler, e a tela segue sem a seção. */
  const [freeUsage, setFreeUsage] = useState<FreeUsageDto | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [formErrors, setFormErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState<Busy | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [choiceBusy, setChoiceBusy] = useState<ChoiceBusy>(null);
  const [defaultFormError, setDefaultFormError] = useState<string | null>(null);
  const [routerFormError, setRouterFormError] = useState<string | null>(null);
  const [defaultPick, setDefaultPick] = useState<string | null>(null);
  const [effortPick, setEffortPick] = useState<ModelEffort | null>(null);
  const [routerPick, setRouterPick] = useState<string | null>(null);
  /** O que o leitor de tela anuncia (salva, conferida, recusada, apagada, modelos salvos). */
  const [announcement, setAnnouncement] = useState("");

  const roundRef = useRef(0);
  const loadedRef = useRef(false);
  const catalogRef = useRef<ProvidersDto | null>(null);
  const busyRef = useRef(false);
  const choiceBusyRef = useRef(false);
  const cancelledRef = useRef<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const defaultSelectRef = useRef<HTMLSelectElement>(null);
  const routerSelectRef = useRef<HTMLSelectElement>(null);
  const nameRefs = useRef(new Map<string, HTMLInputElement>());
  const deleteButtons = useRef(new Map<string, HTMLButtonElement>());

  const applyCatalog = useCallback((next: ProvidersDto) => {
    catalogRef.current = next;
    setCatalog(next);
  }, []);

  const load = useCallback(async () => {
    const round = ++roundRef.current;
    try {
      // Ler o uso grátis é um extra: se falhar, a tela dos provedores segue sem a seção.
      const [providers, defaults, router, free] = await Promise.all([
        listProviders(), getDefaultModel(), getRouterModel(), getFreeUsage().catch(() => null),
      ]);
      if (round !== roundRef.current) return;
      const previous = catalogRef.current;
      const changes = loadedRef.current && previous ? providerStatusAnnouncements(previous.providers, providers.providers) : [];
      loadedRef.current = true;
      applyCatalog(providers);
      setDefaultModelState(defaults);
      setRouterModelState(router);
      setFreeUsage(free);
      setListError(null);
      setState("ready");
      if (changes.length > 0) setAnnouncement(changes.join(" "));
    } catch (error) {
      if (round !== roundRef.current) return;
      if (sessionExpired(error)) return setState("expired");
      setListError(TEXTS.listFailure);
      // Uma falha na releitura silenciosa mantem a lista ja a vista e so avisa.
      setState((current) => (current === "ready" ? current : "error"));
    }
  }, [applyCatalog]);

  /** O que acabou de ser gravado vale mais que uma releitura começada antes: a resposta dela é descartada. */
  const discardPendingReads = () => {
    roundRef.current += 1;
  };

  useEffect(() => {
    if (!readOnly) void load();
  }, [load, readOnly]);

  usePullRefresh(load, !readOnly);

  // Sair da pagina (inclusive para o cache de voltar do navegador) apaga o que foi digitado sem enviar.
  useEffect(() => {
    const forget = () => flushSync(() => setDrafts({}));
    window.addEventListener("pagehide", forget);
    return () => {
      window.removeEventListener("pagehide", forget);
      setDrafts({});
    };
  }, []);

  // Abrir a confirmacao leva o foco a Cancelar; cancelar o devolve ao botao de apagar do provedor.
  useEffect(() => {
    if (confirming) {
      cancelRef.current?.focus();
      return;
    }
    const cancelled = cancelledRef.current;
    cancelledRef.current = null;
    if (cancelled) deleteButtons.current.get(cancelled)?.focus();
  }, [confirming]);

  const bodyReady = state === "ready" && catalog !== null;
  const pending = bodyReady && catalog.ready && catalog.providers.some(providerPending);
  useEffect(() => {
    if (readOnly || !pending) return;
    const timer = window.setInterval(() => void load(), PROVIDERS_POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [load, pending, readOnly]);

  const providers = catalog?.providers ?? [];
  const filteredProviders = useMemo(() => filterProviders(providers, query), [providers, query]);
  const defaultOptions = useMemo(() => usableModels(providers), [providers]);
  const defaultGroups = useMemo(() => modelsByProvider(defaultOptions), [defaultOptions]);
  const routerOptions = useMemo(() => usableModels(providers, routerModel?.providers ?? []), [providers, routerModel?.providers]);

  const currentDefaultKey =
    defaultModel?.default &&
    defaultOptions.some(
      (model) => model.provider === defaultModel.default?.provider && model.model === defaultModel.default?.model,
    )
      ? providerModelKey(defaultModel.default.provider, defaultModel.default.model)
      : "";
  const defaultActiveKey =
    defaultPick && defaultOptions.some((model) => providerModelKey(model.provider, model.model) === defaultPick)
      ? defaultPick
      : currentDefaultKey;
  const pickedDefault = defaultOptions.find((model) => providerModelKey(model.provider, model.model) === defaultActiveKey) ?? null;
  const defaultEffort = pickedDefault
    ? (effortPick && pickedDefault.efforts.includes(effortPick)
        ? effortPick
        : preferredEffort(
            pickedDefault.efforts,
            defaultActiveKey === currentDefaultKey ? defaultModel?.default?.effort : undefined,
          ))
    : null;

  const currentRouterKey =
    routerModel?.model &&
    routerOptions.some((model) => model.provider === routerModel.model?.provider && model.model === routerModel.model?.model)
      ? providerModelKey(routerModel.model.provider, routerModel.model.model)
      : "";
  const routerActiveKey =
    routerPick && routerOptions.some((model) => providerModelKey(model.provider, model.model) === routerPick)
      ? routerPick
      : currentRouterKey;
  const pickedRouter = routerOptions.find((model) => providerModelKey(model.provider, model.model) === routerActiveKey) ?? null;

  function setFormError(id: string, message: string | undefined): void {
    setFormErrors((current) => ({ ...current, [id]: message }));
  }

  function updateProvider(id: string, patch: Partial<ProviderDto>): void {
    if (!catalogRef.current) return;
    applyCatalog({
      ...catalogRef.current,
      providers: catalogRef.current.providers.map((provider) => (provider.id === id ? { ...provider, ...patch } : provider)),
    });
  }

  async function save(provider: ProviderDto, event: FormEvent) {
    event.preventDefault();
    if (busyRef.current || !catalogRef.current?.ready) return;
    const raw = drafts[provider.id] ?? "";
    const problem = keyProblem(raw, provider.name);
    if (problem) {
      setFormError(provider.id, problem);
      nameRefs.current.get(provider.id)?.focus();
      return;
    }
    const value = raw.trim();
    busyRef.current = true;
    setBusy({ kind: "save", id: provider.id });
    setFormError(provider.id, undefined);
    setAnnouncement("");
    try {
      const entry: VaultEntryDto<string> = await saveVaultKey(provider.id, value);
      discardPendingReads();
      updateProvider(provider.id, {
        current: entry.current,
        candidate: entry.candidate,
        connected: entry.current?.status === "valid",
      });
      setDrafts((current) => ({ ...current, [provider.id]: "" }));
      setAnnouncement(TEXTS.savedAnnouncement(provider.name, provider.current !== null));
    } catch (error) {
      if (sessionExpired(error)) setState("expired");
      else if (error instanceof VaultRateLimitError) setFormError(provider.id, TEXTS.rateLimited(providerWaitLabel(error.retryAfterSeconds)));
      else if (error instanceof VaultNotReadyError) {
        if (catalogRef.current) applyCatalog({ ...catalogRef.current, ready: false });
        setFormError(provider.id, TEXTS.notReadySave);
      } else if (error instanceof ApiRequestError && error.kind === "invalid_input") setFormError(provider.id, TEXTS.invalidKey);
      else setFormError(provider.id, TEXTS.saveFailure);
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  async function remove(provider: ProviderDto) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy({ kind: "delete", id: provider.id });
    setDeleteError(null);
    setAnnouncement("");
    try {
      await deleteVaultKey(provider.id);
      updateProvider(provider.id, { current: null, candidate: null, connected: false });
      setDrafts((current) => ({ ...current, [provider.id]: "" }));
      setFormError(provider.id, undefined);
      setConfirming(null);
      setAnnouncement(TEXTS.deleted(provider.name));
      listRef.current?.focus();
      void load();
    } catch (error) {
      if (sessionExpired(error)) setState("expired");
      else setDeleteError(TEXTS.deleteFailure);
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  function askDelete(id: string) {
    setDeleteError(null);
    setConfirming(id);
  }

  function cancelDelete(id: string) {
    cancelledRef.current = id;
    setDeleteError(null);
    setConfirming(null);
  }

  async function saveDefault(event: FormEvent) {
    event.preventDefault();
    if (choiceBusyRef.current) return;
    if (!pickedDefault || !defaultEffort) {
      setDefaultFormError(TEXTS.defaultChoiceRequired);
      defaultSelectRef.current?.focus();
      return;
    }
    choiceBusyRef.current = true;
    setChoiceBusy("default");
    setDefaultFormError(null);
    setAnnouncement("");
    try {
      const result = await setDefaultModel({
        provider: pickedDefault.provider,
        model: pickedDefault.model,
        effort: defaultEffort,
      });
      discardPendingReads();
      setDefaultModelState(result);
      setDefaultPick(null);
      setEffortPick(null);
      setAnnouncement(TEXTS.defaultSaved(pickedDefault.modelName, pickedDefault.providerName));
    } catch (error) {
      if (sessionExpired(error)) setState("expired");
      else {
        const code = error instanceof ApiRequestError ? error.code : undefined;
        setDefaultFormError(
          code === "model_key_missing"
            ? TEXTS.defaultSaveKeyMissing
            : code === "model_key_refused"
              ? TEXTS.defaultSaveKeyRefused
              : code === "model_retired"
                ? TEXTS.defaultSaveModelRetired
                : code === "invalid_input"
                  ? TEXTS.defaultSaveInvalidEffort
                  : TEXTS.defaultSaveFailure,
        );
      }
    } finally {
      choiceBusyRef.current = false;
      setChoiceBusy(null);
    }
  }

  async function saveRouter(event: FormEvent) {
    event.preventDefault();
    if (choiceBusyRef.current) return;
    if (!pickedRouter) {
      setRouterFormError(TEXTS.routerChoiceRequired);
      routerSelectRef.current?.focus();
      return;
    }
    choiceBusyRef.current = true;
    setChoiceBusy("router");
    setRouterFormError(null);
    setAnnouncement("");
    try {
      const result = await setRouterModel({ provider: pickedRouter.provider, model: pickedRouter.model });
      discardPendingReads();
      setRouterModelState(result);
      setRouterPick(null);
      setAnnouncement(TEXTS.routerSaved(pickedRouter.modelName));
    } catch (error) {
      if (sessionExpired(error)) setState("expired");
      else {
        const code = error instanceof ApiRequestError ? error.code : undefined;
        setRouterFormError(
          code === "model_key_missing"
            ? TEXTS.routerSaveKeyMissing
            : code === "model_key_refused"
              ? TEXTS.routerSaveKeyRefused
              : code === "model_retired"
                ? TEXTS.routerSaveModelRetired
                : code === "model_privacy_unsupported"
                  ? TEXTS.routerSavePrivacyUnsupported
                  : TEXTS.routerSaveFailure,
        );
      }
    } finally {
      choiceBusyRef.current = false;
      setChoiceBusy(null);
    }
  }

  async function clearRouterToAppModel() {
    if (choiceBusyRef.current) return;
    choiceBusyRef.current = true;
    setChoiceBusy("clear");
    setRouterFormError(null);
    setAnnouncement("");
    try {
      const result = await clearRouterModel();
      discardPendingReads();
      setRouterModelState(result);
      setRouterPick(null);
      setAnnouncement(TEXTS.routerCleared);
    } catch (error) {
      if (sessionExpired(error)) setState("expired");
      else setRouterFormError(TEXTS.routerClearFailure);
    } finally {
      choiceBusyRef.current = false;
      setChoiceBusy(null);
    }
  }

  const frame = { leadLabel: "Resumo dos provedores", bodyLabel: "Provedores e modelos" };
  const lead = (
    <div className={styles.headBlock}>
      <DetailNav label="Navegação dos provedores" back={<BackLink href={`/${userId}`} label="Voltar" />} title="Configurações" />
      <DetailHeading eyebrow={TEXTS.eyebrow}>{TEXTS.title}</DetailHeading>
      <p className={styles.intro}>{TEXTS.intro}</p>
      <p role="status" className={styles.srOnly}>{announcement}</p>
    </div>
  );

  const unavailable = readOnly ? (
    <DetailMessage>{TEXTS.visitor}</DetailMessage>
  ) : state === "loading" ? (
    <DetailMessage>{TEXTS.loading}</DetailMessage>
  ) : state === "expired" ? (
    <>
      <DetailMessage alert>{TEXTS.sessionExpired}</DetailMessage>
      <Link href="/" className={styles.action}>{TEXTS.signInAgain}</Link>
    </>
  ) : state === "error" ? (
    <>
      <DetailMessage alert>{TEXTS.listFailure}</DetailMessage>
      <button type="button" className={styles.action} onClick={() => { setState("loading"); void load(); }}>{TEXTS.retry}</button>
    </>
  ) : null;

  if (unavailable) return <DetailFrame {...frame} lead={lead}>{unavailable}</DetailFrame>;

  if (!catalog || !defaultModel || !routerModel) return <DetailFrame {...frame} lead={lead}>{null}</DetailFrame>;

  const freeView = freeUsage ? freeUsageView(freeUsage) : null;
  const defaultStatus = defaultModel.status;
  const defaultTone = defaultModelStatusTone(defaultStatus);
  const routerTone = routerModelStatusTone(routerModel.status);

  return (
    <DetailFrame {...frame} lead={lead}>
      {listError ? <p className={styles.notice} role="alert">{listError}</p> : null}
      {!catalog.ready ? <p className={styles.warning} role="alert">{TEXTS.notReady}</p> : null}

      {freeView ? (
        <DetailSection title={FREE_USAGE_TEXTS.title} labelId="provedores-gratis">
          <div className={styles.statusBox} data-tone={freeView.tone} data-free-state={freeView.state} role={freeView.tone === "warning" ? "alert" : undefined}>
            <span className={styles.badge}>{freeView.badge}</span>
            <p>{freeView.text}</p>
            {freeView.used !== undefined && freeView.limit !== undefined ? (
              <span
                className={styles.meter}
                role="progressbar"
                aria-label="Pedidos grátis usados"
                aria-valuemin={0}
                aria-valuemax={freeView.limit}
                aria-valuenow={Math.min(freeView.used, freeView.limit)}
              >
                <span className={styles.meterFill} style={{ width: `${Math.min(100, (freeView.used / freeView.limit) * 100)}%` }} />
              </span>
            ) : null}
          </div>
          {freeView.hint ? <p className={styles.hint}>{freeView.hint}</p> : null}
          <p className={styles.hint}>{FREE_USAGE_TEXTS.intro}</p>
          {freeView.state === "spent" ? (
            <div className={styles.buttons}>
              <button type="button" className={styles.action} data-primary onClick={() => listRef.current?.focus()}>
                {FREE_USAGE_TEXTS.connect}
              </button>
            </div>
          ) : null}
        </DetailSection>
      ) : null}

      <DetailSection title={TEXTS.defaultTitle} labelId="provedores-padrao">
        <div className={styles.statusBox} data-tone={defaultTone} role={defaultTone === "warning" ? "alert" : undefined}>
          <span className={styles.badge}>{defaultModelBadge(defaultStatus)}</span>
          <p>{defaultStatusText(defaultModel, providers)}</p>
        </div>
        <p className={styles.hint}>{TEXTS.defaultIntro}</p>
        {defaultOptions.length === 0 ? (
          <p className={styles.empty}>{TEXTS.defaultNoModels}</p>
        ) : (
          <form className={styles.form} aria-label={TEXTS.defaultSave} noValidate onSubmit={(event) => void saveDefault(event)}>
            <label className={styles.field} htmlFor="provedores-modelo-padrao">
              <span>{TEXTS.defaultSelectLabel}</span>
              <select
                id="provedores-modelo-padrao"
                ref={defaultSelectRef}
                value={defaultActiveKey}
                disabled={choiceBusy !== null || busy !== null}
                onChange={(event) => {
                  setDefaultPick(event.target.value || null);
                  setEffortPick(null);
                  setDefaultFormError(null);
                }}
              >
                <option value="">{TEXTS.defaultSelectPlaceholder}</option>
                {defaultGroups.map((group) => (
                  <optgroup key={group.provider} label={group.providerName}>
                    {group.models.map((model) => (
                      <option key={providerModelKey(model.provider, model.model)} value={providerModelKey(model.provider, model.model)}>
                        {model.modelName}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
            {pickedDefault && pickedDefault.efforts.length > 0 && defaultEffort ? (
              <label className={styles.field} htmlFor="provedores-esforco">
                <span>{TEXTS.effortLabel}</span>
                <select
                  id="provedores-esforco"
                  value={defaultEffort}
                  disabled={choiceBusy !== null || busy !== null}
                  onChange={(event) => setEffortPick(event.target.value as ModelEffort)}
                >
                  {effortOptions(pickedDefault.efforts).map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              </label>
            ) : null}
            {defaultFormError ? <p className={styles.notice} role="alert">{defaultFormError}</p> : null}
            <div className={styles.buttons}>
              <button
                type="submit"
                className={styles.action}
                data-primary
                disabled={choiceBusy !== null || busy !== null}
              >
                {choiceBusy === "default" ? TEXTS.savingDefault : TEXTS.defaultSave}
              </button>
            </div>
          </form>
        )}
      </DetailSection>

      <DetailSection title={TEXTS.routerTitle} labelId="provedores-roteador">
        <div className={styles.statusBox} data-tone={routerTone} role={routerTone === "warning" ? "alert" : undefined}>
          <span className={styles.badge}>{routerModelBadge(routerModel.status)}</span>
          <p>{routerStatusText(routerModel, providers)}</p>
        </div>
        <p className={styles.hint}>{TEXTS.routerIntro}</p>
        {routerOptions.length === 0 ? (
          <p className={styles.empty}>{TEXTS.routerNoModels}</p>
        ) : (
          <form className={styles.form} aria-label={TEXTS.routerSave} noValidate onSubmit={(event) => void saveRouter(event)}>
            <label className={styles.field} htmlFor="provedores-modelo-roteador">
              <span>{TEXTS.routerSelectLabel}</span>
              <select
                id="provedores-modelo-roteador"
                ref={routerSelectRef}
                value={routerActiveKey}
                disabled={choiceBusy !== null || busy !== null}
                onChange={(event) => {
                  setRouterPick(event.target.value || null);
                  setRouterFormError(null);
                }}
              >
                <option value="">{TEXTS.routerSelectPlaceholder}</option>
                {routerOptions.map((model) => (
                  <option key={providerModelKey(model.provider, model.model)} value={providerModelKey(model.provider, model.model)}>
                    {model.modelName}
                  </option>
                ))}
              </select>
            </label>
            {routerFormError ? <p className={styles.notice} role="alert">{routerFormError}</p> : null}
            <div className={styles.buttons}>
              <button
                type="submit"
                className={styles.action}
                data-primary
                disabled={choiceBusy !== null || busy !== null}
              >
                {choiceBusy === "router" ? TEXTS.savingRouter : TEXTS.routerSave}
              </button>
              {routerModel.model ? (
                <button
                  type="button"
                  className={styles.action}
                  disabled={choiceBusy !== null || busy !== null}
                  onClick={() => void clearRouterToAppModel()}
                >
                  {TEXTS.routerUseApp}
                </button>
              ) : null}
            </div>
          </form>
        )}
        {routerOptions.length === 0 && routerModel.model ? (
          <div className={styles.buttons}>
            <button
              type="button"
              className={styles.action}
              disabled={choiceBusy !== null || busy !== null}
              onClick={() => void clearRouterToAppModel()}
            >
              {TEXTS.routerUseApp}
            </button>
          </div>
        ) : null}
      </DetailSection>

      <div ref={listRef} tabIndex={-1} className={styles.anchor}>
        <DetailSection title={TEXTS.providersTitle} count={catalog.providers.length} labelId="provedores-lista">
          {catalog.providers.length === 0 ? (
            <p className={styles.empty}>{catalog.published ? TEXTS.empty : TEXTS.emptyCatalog}</p>
          ) : (
            <>
              <label className={styles.underlineSearch}>
                <Search {...detailIcon} />
                <input
                  type="search"
                  value={query}
                  placeholder={TEXTS.searchPlaceholder}
                  aria-label={TEXTS.searchLabel}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </label>
              {filteredProviders.length === 0 ? (
                <p className={styles.empty}>{TEXTS.noResults(query.trim())}</p>
              ) : (
                <ul className={styles.list}>
                  {filteredProviders.map((provider) => {
                    const hasKey = provider.current !== null || provider.candidate !== null;
                    const inputId = `provedor-chave-${provider.id}`;
                    return (
                      <li key={provider.id} className={styles.row} data-provider={provider.id}>
                        <div className={styles.text}>
                          <span className={styles.titleLine}>
                            <span className={styles.name}>{provider.name}</span>
                            {provider.current ? (
                              <span className={styles.alias}>
                                {provider.current.lastFour ? TEXTS.lastFour(provider.current.lastFour) : TEXTS.lastFourHidden}
                              </span>
                            ) : null}
                          </span>

                          {provider.current ? (
                            <span className={styles.facts}>
                              <span className={styles.status} data-tone={providerKeyStatusTone(provider.current.status, provider.current.checkFailed)}>
                                {TEXTS.currentLine(providerKeyStatusLabel(provider.current))}
                              </span>
                              {provider.current.status === "rejected" ? <span>{TEXTS.currentRejected}</span> : null}
                              {provider.current.status === "checking" && provider.current.checkFailed ? <span>{TEXTS.checkFailed}</span> : null}
                            </span>
                          ) : null}

                          {provider.candidate ? (
                            <span className={styles.facts}>
                              <span className={styles.status} data-tone={providerKeyStatusTone(provider.candidate.status, provider.candidate.checkFailed)}>
                                {TEXTS.candidateLine(
                                  provider.candidate.lastFour ? TEXTS.lastFour(provider.candidate.lastFour) : null,
                                  providerKeyStatusLabel(provider.candidate),
                                )}
                              </span>
                              {provider.candidate.status === "checking" && !provider.candidate.checkFailed && provider.current ? (
                                <span>{TEXTS.swapKeepingPrevious}</span>
                              ) : null}
                              {provider.candidate.status === "rejected" ? (
                                <span>{provider.current ? TEXTS.candidateRejectedKeepingPrevious : TEXTS.candidateRejected}</span>
                              ) : null}
                              {provider.candidate.status === "checking" && provider.candidate.checkFailed ? (
                                <span>{provider.current ? TEXTS.checkFailedKeepingPrevious : TEXTS.checkFailed}</span>
                              ) : null}
                            </span>
                          ) : null}

                          {!hasKey ? (
                            <span className={styles.facts}>
                              <span>{TEXTS.noKeySaved}</span>
                            </span>
                          ) : null}
                        </div>

                        <form
                          className={styles.form}
                          aria-label={TEXTS.formLabel(provider.name)}
                          noValidate
                          onSubmit={(event) => void save(provider, event)}
                        >
                          <label className={styles.field} htmlFor={inputId}>
                            <span>{TEXTS.keyField(provider.name)}</span>
                            <input
                              id={inputId}
                              ref={(node) => {
                                if (node) nameRefs.current.set(provider.id, node);
                                else nameRefs.current.delete(provider.id);
                              }}
                              type="password"
                              value={drafts[provider.id] ?? ""}
                              placeholder={catalog.ready ? TEXTS.keyPlaceholder : undefined}
                              autoComplete="off"
                              spellCheck={false}
                              maxLength={VAULT_KEY_MAX_LENGTH}
                              disabled={!catalog.ready || busy !== null}
                              onChange={(event) => {
                                const value = event.target.value;
                                setDrafts((current) => ({ ...current, [provider.id]: value }));
                                if (formErrors[provider.id]) setFormError(provider.id, undefined);
                              }}
                            />
                          </label>
                          {formErrors[provider.id] ? <p className={styles.notice} role="alert">{formErrors[provider.id]}</p> : null}
                          <div className={styles.buttons}>
                            <button
                              type="submit"
                              className={styles.action}
                              data-primary
                              disabled={!catalog.ready || busy !== null}
                              aria-label={TEXTS.saveLabel(provider.name, provider.current !== null)}
                            >
                              {busy?.kind === "save" && busy.id === provider.id
                                ? TEXTS.saving
                                : provider.current
                                  ? TEXTS.replace
                                  : TEXTS.save}
                            </button>
                            {hasKey && confirming !== provider.id ? (
                              <button
                                ref={(node) => {
                                  if (node) deleteButtons.current.set(provider.id, node);
                                  else deleteButtons.current.delete(provider.id);
                                }}
                                type="button"
                                className={styles.action}
                                data-danger
                                disabled={busy !== null}
                                aria-label={TEXTS.deleteLabel(provider.name)}
                                onClick={() => askDelete(provider.id)}
                              >
                                {TEXTS.delete}
                              </button>
                            ) : null}
                          </div>
                        </form>

                        {confirming === provider.id ? (
                          <div className={styles.confirm}>
                            <p id={`apagar-provedor-${provider.id}`}>{TEXTS.deleteConfirmation(provider.name)}</p>
                            {deleteError ? <p className={styles.notice} role="alert">{deleteError}</p> : null}
                            <div className={styles.buttons}>
                              <button
                                type="button"
                                className={styles.action}
                                data-danger
                                data-confirming="true"
                                disabled={busy !== null}
                                aria-describedby={`apagar-provedor-${provider.id}`}
                                onClick={() => void remove(provider)}
                              >
                                {busy?.kind === "delete" && busy.id === provider.id ? TEXTS.deleting : TEXTS.deleteNow}
                              </button>
                              <button
                                ref={cancelRef}
                                type="button"
                                className={styles.action}
                                aria-describedby={`apagar-provedor-${provider.id}`}
                                onClick={() => cancelDelete(provider.id)}
                              >
                                {TEXTS.cancel}
                              </button>
                            </div>
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}
        </DetailSection>
      </div>
    </DetailFrame>
  );
}
