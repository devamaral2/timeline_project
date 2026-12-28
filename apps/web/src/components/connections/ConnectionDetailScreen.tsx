"use client";

import type { ComposioConnectionDto, ComposioKeyFormDto, ComposioToolAccess, ComposioToolkitDetailDto } from "@repo/contracts";
import { ChevronDown, ExternalLink, Search, Sparkles } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BackLink, DetailFrame, DetailMessage, DetailNav, DetailSection, detailIcon, detailStyles } from "@/components/detail/detail-parts";
import { refusalText } from "@/lib/agent-chat/chat-failures";
import { ApiError } from "@/lib/api/authed-fetch";
import { ApiRequestError } from "@/lib/api/client-request";
import {
  deleteConnection,
  getConnectionToolkitDetail,
  refreshConnectionToolkitGuide,
  startConnection,
} from "@/lib/api/connections";
import { SERVICE_KEY_TEXTS } from "@/lib/connections/service-key-texts";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { useReadOnly } from "@/lib/session/read-only-store";
import { ComposioKeySetup } from "./composio-key-setup";
import styles from "./connection-detail.module.css";
import {
  CONNECTION_FAILURE,
  CONNECTION_STATUS_LABEL,
  GUIDE_REFRESH_LIMIT_NOTICE,
  guideRefreshLockLabel,
  isKeyMissing,
  returnNotice,
  safeHttpUrl,
  ToolkitLogo,
} from "./connection-shared";
import { ServiceKeyDialog, ServiceKeyForm } from "./service-key-form";

type LoadState = "loading" | "ready" | "unconfigured" | "not_found" | "error";
type ToolFilterKey = "all" | ComposioToolAccess | "chat";

const GUIDE_POLL_INTERVAL_MS = 2000;

const TOOL_ACCESS_LABEL: Record<ComposioToolAccess, string> = {
  read: "LEITURA",
  write: "ESCRITA",
  send: "ENVIO",
};

function withOccurrenceKeys<T>(items: readonly T[], baseKeyOf: (item: T) => string): Array<{ key: string; item: T }> {
  const counts = new Map<string, number>();
  return items.map((item) => {
    const base = baseKeyOf(item);
    const seen = counts.get(base) ?? 0;
    counts.set(base, seen + 1);
    return { key: seen === 0 ? base : `${base}#${seen}`, item };
  });
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Continua para o fallback por textarea.
    }
  }
  if (typeof document === "undefined") return false;
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  try {
    return typeof document.execCommand === "function" ? document.execCommand("copy") : false;
  } catch {
    return false;
  } finally {
    textarea.remove();
  }
}

/** Quantas ferramentas a lista mostra de cada vez: um servico como o GitHub tem mais de 1300. */
export const TOOLS_PAGE = 100;

/** O botao que mostra o proximo bloco: quantas entram e quantas ja estao a vista do total filtrado. */
export function moreToolsLabel(shown: number, total: number): string {
  return `Mostrar mais ${Math.min(TOOLS_PAGE, total - shown)} · ${shown} de ${total}`;
}

function accountStateLabel(accounts: readonly ComposioConnectionDto[]): {
  statusKey: "NONE" | "ACTIVE" | "EXPIRED";
  inline: string;
  fact: string;
  tone: "brand" | "danger" | undefined;
} {
  if (accounts.length === 0) {
    return { statusKey: "NONE", inline: "Não conectada", fact: "Sem conta ligada", tone: undefined };
  }
  const active = accounts.find((account) => account.status === "ACTIVE");
  if (active) {
    return { statusKey: "ACTIVE", inline: "Ativa", fact: "Conectada · Tool Router", tone: "brand" };
  }
  const first = accounts[0];
  return {
    statusKey: "EXPIRED",
    inline: CONNECTION_STATUS_LABEL[first.status],
    fact: first.status === "EXPIRED" ? "Expirada" : first.status === "FAILED" ? "Falhou" : "Desativada",
    tone: "danger",
  };
}

/**
 * Detalhe de um serviço do Composio (`/{userId}/conexoes/{slug}`): status imediato, ações de conectar/reconectar e
 * desconectar em dois passos, tabela de fatos em `dl` e links oficiais do MCP e do toolkit no Composio.
 */
export function ConnectionDetailScreen({ userId, slug }: { userId: string; slug: string }) {
  const readOnly = useReadOnly();
  const [state, setState] = useState<LoadState>("loading");
  const [detail, setDetail] = useState<ComposioToolkitDetailDto | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  /** O que o modal de "Conectar" está pedindo, num serviço sem login. */
  const [asking, setAsking] = useState<ComposioKeyFormDto | null>(null);
  const [toolQuery, setToolQuery] = useState("");
  const [toolFilter, setToolFilter] = useState<ToolFilterKey>("all");
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [toolsShown, setToolsShown] = useState(TOOLS_PAGE);
  const [refreshingGuide, setRefreshingGuide] = useState(false);
  const [copiedPromptIndex, setCopiedPromptIndex] = useState<number | null>(null);
  const mountedRef = useRef(true);
  // Toda leitura do detalhe (carga, polling) guarda o numero da vez; uma mutacao que deu certo (desconectar, atualizar o
  // guia) tambem avanca o numero, entao a resposta de uma leitura comecada antes dela nao desfaz o que a tela ja mostra.
  const loadIdRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    const loadId = ++loadIdRef.current;
    try {
      const result = await getConnectionToolkitDetail(slug);
      if (!mountedRef.current || loadId !== loadIdRef.current) return;
      setDetail(result);
      setState("ready");
    } catch (error) {
      if (!mountedRef.current || loadId !== loadIdRef.current) return;
      if (isKeyMissing(error)) {
        setState("unconfigured");
        return;
      }
      if (error instanceof ApiRequestError && error.kind === "not_found") {
        setState("not_found");
        return;
      }
      setState((current) => (current === "ready" ? current : "error"));
      setNotice({ ok: false, text: CONNECTION_FAILURE });
    }
  }, [slug]);

  useEffect(() => {
    setState("loading");
    setDetail(null);
    setConfirmingId(null);
    setNotice(null);
    setAsking(null);
    setToolQuery("");
    setToolFilter("all");
    setExpandedTools({});
    setToolsShown(TOOLS_PAGE);
    setCopiedPromptIndex(null);
    void load();
    const back = returnNotice(window.location.search);
    if (back) {
      setNotice(back);
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, [load]);

  const guideStatus = detail?.guide.status;
  useEffect(() => {
    if (state !== "ready" || guideStatus !== "generating") return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const poll = async () => {
      // A leitura do polling tem a sua propria vez: uma carga pendente comecada antes (o pull-refresh) fica velha e nao
      // devolve o guia "gerando" por cima do pronto que o polling trouxe.
      const pollId = ++loadIdRef.current;
      try {
        const updated = await getConnectionToolkitDetail(slug);
        if (cancelled) return;
        if (pollId !== loadIdRef.current) {
          // Uma carga ou mutacao veio depois: esta resposta e velha; o polling segue enquanto o guia estiver gerando.
          timer = setTimeout(() => void poll(), GUIDE_POLL_INTERVAL_MS);
          return;
        }
        setDetail(updated);
        if (updated.guide.status === "generating") {
          timer = setTimeout(() => void poll(), GUIDE_POLL_INTERVAL_MS);
        }
      } catch (error) {
        if (cancelled) return;
        if (isKeyMissing(error)) {
          setState("unconfigured");
          return;
        }
        timer = setTimeout(() => void poll(), GUIDE_POLL_INTERVAL_MS);
      }
    };

    timer = setTimeout(() => void poll(), GUIDE_POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [slug, state, guideStatus]);

  usePullRefresh(load);

  const tools = detail?.tools ?? [];
  const hasChatTools = useMemo(() => tools.some((tool) => tool.enabledInChat), [tools]);
  const filteredTools = useMemo(() => {
    const normalizedQuery = toolQuery.trim().toLowerCase();
    return tools.filter((tool) => {
      const matchesFilter =
        toolFilter === "all"
          ? true
          : toolFilter === "chat"
            ? tool.enabledInChat
            : tool.access === toolFilter;
      if (!matchesFilter) return false;
      if (!normalizedQuery) return true;
      return (
        tool.slug.toLowerCase().includes(normalizedQuery) ||
        tool.name.toLowerCase().includes(normalizedQuery) ||
        tool.description.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [tools, toolFilter, toolQuery]);

  function toggleToolParams(toolSlug: string) {
    setExpandedTools((current) => ({ ...current, [toolSlug]: !current[toolSlug] }));
  }

  async function refreshGuide() {
    setRefreshingGuide(true);
    setNotice(null);
    setCopiedPromptIndex(null);
    try {
      const nextGuide = await refreshConnectionToolkitGuide(slug);
      setDetail((current) => (current ? { ...current, guide: nextGuide } : current));
      // Rele do servidor: a carga nova passa a vez a frente das leituras pendentes, que ficam velhas.
      void load();
    } catch (error) {
      const refused = refusalText(error);
      if (refused) {
        // Os pedidos demais em andamento tambem sao 429: quem diz o que houve e o texto do servidor.
        setNotice({ ok: false, text: refused });
      } else if (error instanceof ApiError && error.status === 429) {
        // Passou do limite da semana: a carga nova traz a data em que a proxima cabe.
        setNotice({ ok: false, text: GUIDE_REFRESH_LIMIT_NOTICE });
        void load();
      } else {
        if (isKeyMissing(error)) void load();
        setNotice({ ok: false, text: "Não foi possível atualizar o guia inicial. Tente novamente." });
      }
    } finally {
      setRefreshingGuide(false);
    }
  }

  async function copyPrompt(prompt: string, index: number) {
    const copied = await copyTextToClipboard(prompt);
    if (copied) {
      setCopiedPromptIndex(index);
      setNotice({ ok: true, text: "Pedido copiado para colar no chat." });
      return;
    }
    setNotice({ ok: false, text: "Não foi possível copiar automaticamente. Selecione o texto do exemplo." });
  }

  async function connect(toolkitSlug: string) {
    setBusy(`connect:${toolkitSlug}`);
    setNotice(null);
    try {
      const callbackUrl = `${window.location.origin}/${userId}/conexoes/${encodeURIComponent(toolkitSlug)}`;
      const next = await startConnection(toolkitSlug, callbackUrl);
      if (next.kind === "key") {
        setAsking(next.form);
        setBusy(null);
        return;
      }
      const targetUrl = next.kind === "login" ? safeHttpUrl(next.redirectUrl) : null;
      if (!targetUrl) {
        setNotice({ ok: false, text: "Não foi possível abrir a conexão. Tente novamente." });
        setBusy(null);
        return;
      }
      window.location.assign(targetUrl);
    } catch (error) {
      if (isKeyMissing(error)) void load();
      setNotice({ ok: false, text: "Não foi possível abrir a conexão. Tente novamente." });
      setBusy(null);
    }
  }

  async function disconnect(account: ComposioConnectionDto, toolkitName: string) {
    if (confirmingId !== account.id) {
      setConfirmingId(account.id);
      return;
    }
    setBusy(account.id);
    setNotice(null);
    try {
      await deleteConnection(account.id);
      setDetail((current) => (
        current
          ? { ...current, accounts: current.accounts.filter((item) => item.id !== account.id) }
          : current
      ));
      setNotice({ ok: true, text: `${toolkitName} desconectado.` });
      // Rele do servidor: a carga nova passa a vez a frente das leituras pendentes, que ficam velhas.
      void load();
    } catch (error) {
      if (isKeyMissing(error)) void load();
      setNotice({ ok: false, text: "Não foi possível desconectar. Tente novamente." });
    } finally {
      setBusy(null);
      setConfirmingId(null);
    }
  }

  const closeKeyDialog = useCallback(() => setAsking(null), []);

  function keySaved(name: string) {
    setAsking(null);
    setNotice({ ok: true, text: SERVICE_KEY_TEXTS.saved(name) });
    void load();
  }

  function keyMissing() {
    setAsking(null);
    void load();
  }

  const frame = { leadLabel: "Resumo da conexão", bodyLabel: "Documentação oficial e contas" };
  const topNav = (
    <DetailNav
      label="Navegação da conexão"
      back={<BackLink href={`/${userId}/conexoes`}>Conexões</BackLink>}
      title="Configurações"
    />
  );

  if (state !== "ready" || !detail) {
    return (
      <DetailFrame {...frame} lead={topNav}>
        {state === "unconfigured" ? (
          <ComposioKeySetup onReady={load} />
        ) : state === "not_found" ? (
          <DetailMessage>Serviço não encontrado no seu projeto do Composio.</DetailMessage>
        ) : state === "error" ? (
          <DetailMessage alert>Não foi possível carregar os detalhes da conexão. Tente novamente.</DetailMessage>
        ) : (
          <DetailMessage>Carregando conexão…</DetailMessage>
        )}
      </DetailFrame>
    );
  }

  const statusInfo = accountStateLabel(detail.accounts);
  const singleAccount = detail.accounts.length === 1 ? detail.accounts[0] : null;
  const hasExpiredAccount = detail.accounts.some((account) => account.status !== "ACTIVE");
  const accountSummary = detail.accounts.length === 0
    ? "—"
    : detail.accounts.map((account) => account.alias || account.id).join(", ");
  const eyebrow = detail.categories.length > 0 ? `Composio · ${detail.categories[0]}` : "Composio";

  const lead = (
    <div className={styles.leadBlock}>
      {topNav}
      <p className={detailStyles.eyebrow}>{eyebrow}</p>
      <div className={styles.titleLine}>
        <ToolkitLogo toolkit={detail} className={styles.logoLg} size={40} />
        <div className={styles.titleMeta}>
          <h1 className={styles.display}>{detail.name}</h1>
          <span className={styles.statusInline} data-status={statusInfo.statusKey}>
            <span className={styles.statusMark} aria-hidden="true" />
            {statusInfo.inline}
          </span>
        </div>
      </div>
      {detail.description ? <p className={styles.description}>{detail.description}</p> : null}

      {readOnly ? null : (
        <div className={styles.actionRow}>
          {detail.accounts.length === 0 ? (
            <button
              type="button"
              className={styles.btnFlat}
              data-primary="true"
              disabled={busy !== null}
              onClick={() => void connect(detail.slug)}
            >
              {busy === `connect:${detail.slug}` ? "Abrindo…" : "Conectar no Composio"}
            </button>
          ) : (
            <>
              {hasExpiredAccount ? (
                <button
                  type="button"
                  className={styles.btnFlat}
                  data-primary="true"
                  disabled={busy !== null}
                  onClick={() => void connect(detail.slug)}
                >
                  {busy === `connect:${detail.slug}` ? "Abrindo…" : "Reconectar"}
                </button>
              ) : null}
              <button
                type="button"
                className={styles.btnFlat}
                data-tone="brand"
                disabled={busy !== null}
                onClick={() => void connect(detail.slug)}
              >
                {busy === `connect:${detail.slug}` ? "Abrindo…" : "Outra conta"}
              </button>
              {singleAccount ? (
                <button
                  type="button"
                  className={styles.btnFlat}
                  data-tone="danger"
                  data-confirming={confirmingId === singleAccount.id || undefined}
                  disabled={busy !== null}
                  aria-label={confirmingId === singleAccount.id ? `Confirmar desconexão de ${detail.name}` : `Desconectar ${detail.name}`}
                  onClick={() => void disconnect(singleAccount, detail.name)}
                  onBlur={() => setConfirmingId((current) => (current === singleAccount.id ? null : current))}
                >
                  {busy === singleAccount.id ? "Desconectando…" : confirmingId === singleAccount.id ? "Confirmar?" : "Desconectar"}
                </button>
              ) : null}
            </>
          )}
        </div>
      )}

      <dl className={styles.facts} aria-label="Fatos da conexão">
        <div className={styles.fact}>
          <dt>Estado</dt>
          <dd data-tone={statusInfo.tone}>{statusInfo.fact}</dd>
        </div>
        <div className={styles.fact}>
          <dt>{detail.accounts.length > 1 ? "Contas" : "Conta"}</dt>
          <dd className={styles.mono}>{accountSummary}</dd>
        </div>
        <div className={styles.fact}>
          <dt>No chat</dt>
          <dd data-tone={detail.chatSupport.status === "enabled" ? "brand" : undefined}>{detail.chatSupport.label}</dd>
        </div>
        <div className={styles.fact}>
          <dt>Autenticação</dt>
          <dd className={styles.mono}>{detail.authSchemes.length > 0 ? detail.authSchemes.join(", ") : "—"}</dd>
        </div>
      </dl>
    </div>
  );

  const guideMcpUrl = safeHttpUrl(detail.guide.content?.officialMcpDocUrl);
  const guideRefreshLock = detail.guide.refreshAvailableAt ? guideRefreshLockLabel(detail.guide.refreshAvailableAt) : null;
  const mcpDocUrl = guideMcpUrl ?? detail.docs.composioMcpUrl;
  const docEntries = [
    { label: "Documentação oficial do MCP", rawHref: mcpDocUrl },
    { label: "Documentação do serviço no Composio", rawHref: detail.docs.composioToolkitUrl },
    ...(detail.docs.serviceAppUrl ? [{ label: `Site oficial de ${detail.name}`, rawHref: detail.docs.serviceAppUrl }] : []),
  ].flatMap((entry) => {
    const href = safeHttpUrl(entry.rawHref);
    return href ? [{ label: entry.label, href }] : [];
  });

  const filterButtons: Array<{ key: ToolFilterKey; label: string }> = [
    { key: "all", label: "Todas" },
    { key: "read", label: "Leitura" },
    { key: "write", label: "Escrita" },
    { key: "send", label: "Envio" },
    ...(hasChatTools ? [{ key: "chat" as const, label: "No chat" }] : []),
  ];

  return (
    <DetailFrame {...frame} lead={lead}>
      {notice ? <p role={notice.ok ? "status" : "alert"} className={styles.notice} data-ok={notice.ok || undefined}>{notice.text}</p> : null}
      {asking ? (
        <ServiceKeyDialog
          service={detail}
          form={asking}
          hasAccount={detail.accounts.length > 0}
          onClose={closeKeyDialog}
          onSaved={() => keySaved(detail.name)}
          onKeyMissing={keyMissing}
        />
      ) : null}

      {detail.keyForm && !readOnly ? (
        <DetailSection title={SERVICE_KEY_TEXTS.title} labelId="conexao-chave">
          <ServiceKeyForm
            key={detail.slug}
            service={detail}
            form={detail.keyForm}
            hasAccount={detail.accounts.length > 0}
            onSaved={() => keySaved(detail.name)}
            onKeyMissing={keyMissing}
          />
        </DetailSection>
      ) : null}

      {detail.accounts.length > 1 ? (
        <DetailSection title="Contas ligadas" count={detail.accounts.length} labelId="conexao-contas">
          <ul className={styles.list}>
            {detail.accounts.map((account) => (
              <li key={account.id} className={styles.accountRow}>
                <div className={styles.accountInfo}>
                  <span className={styles.accountAlias}>{account.alias || account.id}</span>
                  <span className={styles.statusInline} data-status={account.status}>
                    <span className={styles.statusMark} aria-hidden="true" />
                    {CONNECTION_STATUS_LABEL[account.status]}
                  </span>
                </div>
                {readOnly ? null : (
                  <button
                    type="button"
                    className={styles.btnFlat}
                    data-tone="danger"
                    data-confirming={confirmingId === account.id || undefined}
                    disabled={busy !== null}
                    aria-label={confirmingId === account.id ? `Confirmar desconexão de ${account.alias || detail.name}` : `Desconectar ${account.alias || detail.name}`}
                    onClick={() => void disconnect(account, detail.name)}
                    onBlur={() => setConfirmingId((current) => (current === account.id ? null : current))}
                  >
                    {busy === account.id ? "Desconectando…" : confirmingId === account.id ? "Confirmar?" : "Desconectar"}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </DetailSection>
      ) : null}

      {docEntries.length > 0 ? (
        <DetailSection title="Documentação oficial" labelId="conexao-docs">
          <ul className={styles.list}>
            {docEntries.map((entry) => (
              <li key={entry.label} className={styles.docRow}>
                <a
                  href={entry.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.docLink}
                >
                  <span className={styles.docText}>
                    <span className={styles.docTitle}>{entry.label}</span>
                    <span className={styles.docUrl}>{entry.href}</span>
                  </span>
                  <ExternalLink className={styles.docIcon} {...detailIcon} />
                </a>
              </li>
            ))}
          </ul>
        </DetailSection>
      ) : null}

      {detail.guide.status === "generating" && !detail.guide.content ? (
        <DetailSection title="Guia inicial" labelId="conexao-guia-gerando">
          <div className={styles.guideGen} aria-live="polite">
            <div className={styles.guideBanner}>
              <div className={styles.guideBannerHead}>
                <div className={styles.guideIdentity}>
                  <span className={styles.guideMark} aria-hidden="true">
                    <Sparkles {...detailIcon} />
                  </span>
                  <span className={styles.guideEyebrow}>Consultando documentação · 1ª visita</span>
                </div>
              </div>
              <div className={styles.progressTrack} aria-hidden="true">
                <div className={styles.progressFill} />
              </div>
              <ol className={styles.traceList}>
                <li className={styles.traceStep} data-state="done">
                  <span className={styles.traceDot} aria-hidden="true" />
                  <span>Metadados de {detail.name} lidos no Composio</span>
                </li>
                <li className={styles.traceStep} data-state="active">
                  <span className={styles.traceDot} aria-hidden="true" />
                  <span>
                    {tools.length > 0
                      ? `Inspecionando ${tools.length} ferramentas e parâmetros reais`
                      : "Inspecionando ferramentas e parâmetros reais"}
                  </span>
                </li>
                <li className={styles.traceStep} data-state="pending">
                  <span className={styles.traceDot} aria-hidden="true" />
                  <span>Escrevendo guia inicial em português e salvando em cache</span>
                </li>
              </ol>
            </div>
            <div className={styles.skelGroup} aria-hidden="true">
              <div className={`${styles.skelBar} ${styles.skelTitle}`} />
              <div className={`${styles.skelBar} ${styles.skelWide}`} />
              <div className={`${styles.skelBar} ${styles.skelMid}`} />
            </div>
            <div className={styles.skelGroup} aria-hidden="true">
              <div className={`${styles.skelBar} ${styles.skelTitle}`} />
              <div className={`${styles.skelBar} ${styles.skelWide}`} />
              <div className={`${styles.skelBar} ${styles.skelMid}`} />
            </div>
          </div>
        </DetailSection>
      ) : null}

      {detail.guide.status === "failed" && !detail.guide.content ? (
        <DetailSection title="Guia inicial" labelId="conexao-guia-falha">
          <div className={styles.guideBanner} data-tone="danger" role="alert">
            <span className={styles.guideEyebrow}>Não foi possível gerar o guia inicial</span>
            <p className={styles.guideErrorText}>
              {detail.guide.error ?? "Não foi possível gerar o guia inicial deste serviço."}
            </p>
            {readOnly ? null : (
              <div className={styles.actionRow}>
                {guideRefreshLock ? (
                  <span className={styles.guideLock}>{guideRefreshLock}</span>
                ) : (
                  <button
                    type="button"
                    className={styles.btnFlat}
                    disabled={refreshingGuide}
                    onClick={() => void refreshGuide()}
                  >
                    {refreshingGuide ? "Gerando…" : "Tentar gerar novamente"}
                  </button>
                )}
              </div>
            )}
          </div>
        </DetailSection>
      ) : null}

      {/* Com um guia na mao (pronto, ou o anterior enquanto o novo e gerado ou depois de a tentativa falhar), ele fica a vista. */}
      {detail.guide.content ? (
        <>
          <DetailSection title="Guia inicial" labelId="conexao-guia">
            <p className={styles.overviewText}>{detail.guide.content.overview}</p>
            {detail.guide.status === "failed" ? (
              <p role="alert" className={styles.notice}>
                Não foi possível gerar um guia novo; este é o anterior. {detail.guide.error}
              </p>
            ) : null}
            <div className={styles.provenance}>
              {detail.guide.status === "generating" ? (
                <span aria-live="polite">Gerando um guia novo · este fica até ele ficar pronto</span>
              ) : (
                <span>
                  Gerado pelo agente · {detail.guide.toolCount ?? tools.length} ferramentas reais lidas · salvo em cache
                </span>
              )}
              {readOnly || detail.guide.status === "generating" ? null : guideRefreshLock ? (
                <span className={styles.guideLock}>{guideRefreshLock}</span>
              ) : (
                <button
                  type="button"
                  className={styles.linkSubtle}
                  disabled={refreshingGuide}
                  onClick={() => void refreshGuide()}
                >
                  {refreshingGuide ? "Atualizando…" : detail.guide.status === "failed" ? "Tentar de novo" : "Atualizar guia"}
                </button>
              )}
            </div>
          </DetailSection>

          {detail.guide.content.capabilities.length > 0 ? (
            <DetailSection title="O que o agente consegue fazer" labelId="conexao-capacidades">
              <div className={styles.capList}>
                {withOccurrenceKeys(detail.guide.content.capabilities, (cap) => `${cap.group}-${cap.access}`).map(({ key, item: cap }) => (
                  <article key={key} className={styles.capBlock}>
                    <div className={styles.capHead}>
                      <h3 className={styles.capTitle}>{cap.group}</h3>
                      <span className={styles.permTag} data-access={cap.access}>
                        {cap.accessNote
                          ? `${TOOL_ACCESS_LABEL[cap.access]} · ${cap.accessNote}`
                          : TOOL_ACCESS_LABEL[cap.access]}
                      </span>
                    </div>
                    <ul className={styles.capItems}>
                      {withOccurrenceKeys(cap.items, (entry) => entry).map(({ key: itemKey, item }) => (
                        <li key={itemKey}>{item}</li>
                      ))}
                    </ul>
                  </article>
                ))}
              </div>
            </DetailSection>
          ) : null}

          {detail.guide.content.examples.length > 0 ? (
            <DetailSection title="Exemplos para pedir no chat" labelId="conexao-exemplos">
              <ul className={styles.list}>
                {withOccurrenceKeys(
                  detail.guide.content.examples,
                  (example) => `${example.command ?? "none"}-${example.prompt}`,
                ).map(({ key, item: example }, idx) => (
                  <li key={key} className={styles.exampleRow}>
                    <button
                      type="button"
                      className={styles.exampleBtn}
                      onClick={() => void copyPrompt(example.prompt, idx)}
                    >
                      <span className={styles.exampleText}>
                        {example.command ? <code className={styles.exampleCommand}>{example.command}</code> : null}
                        <span className={styles.examplePrompt}>{example.prompt}</span>
                      </span>
                      <span className={styles.copyCue}>{copiedPromptIndex === idx ? "Copiado" : "Copiar"}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </DetailSection>
          ) : null}

          {detail.guide.content.caveats.length > 0 ? (
            <DetailSection title="Cuidados e limites" labelId="conexao-cuidados">
              <ul className={styles.caveatList}>
                {withOccurrenceKeys(detail.guide.content.caveats, (caveat) => caveat).map(({ key, item: caveat }) => (
                  <li key={key} className={styles.caveatItem}>
                    {caveat}
                  </li>
                ))}
              </ul>
            </DetailSection>
          ) : null}
        </>
      ) : null}

      <DetailSection title="Ferramentas disponíveis" count={tools.length} labelId="conexao-ferramentas">
        {tools.length === 0 ? (
          <p className={styles.emptyTools}>Nenhuma ferramenta disponível listada para este serviço.</p>
        ) : (
          <div className={styles.explorer}>
            <label className={styles.underlineSearch}>
              <Search {...detailIcon} />
              <input
                type="search"
                value={toolQuery}
                placeholder="Filtrar por nome, slug ou descrição…"
                aria-label="Filtrar ferramentas disponíveis"
                onChange={(event) => {
                  setToolQuery(event.target.value);
                  setToolsShown(TOOLS_PAGE);
                }}
              />
            </label>

            <fieldset className={styles.filterBar} aria-label="Filtrar ferramentas por acesso">
              {filterButtons.map((btn) => (
                <button
                  key={btn.key}
                  type="button"
                  className={styles.filterBtn}
                  aria-pressed={toolFilter === btn.key}
                  onClick={() => {
                    setToolFilter(btn.key);
                    setToolsShown(TOOLS_PAGE);
                  }}
                >
                  {btn.label}
                </button>
              ))}
            </fieldset>

            {filteredTools.length === 0 ? (
              <p className={styles.emptyTools}>Nenhuma ferramenta corresponde ao filtro.</p>
            ) : (
              <>
              <ul className={styles.list}>
                {filteredTools.slice(0, toolsShown).map((tool) => {
                  const isExpanded = Boolean(expandedTools[tool.slug]);
                  const panelId = `tool-params-${tool.slug}`;
                  return (
                    <li key={tool.slug} className={styles.toolRow}>
                      <div className={styles.toolHeader}>
                        <div className={styles.toolIdentity}>
                          <span className={styles.toolName}>{tool.name}</span>
                          <code className={styles.toolSlug}>{tool.slug}</code>
                        </div>
                        <div className={styles.toolBadges}>
                          {tool.enabledInChat ? <span className={styles.chatTag}>Ativa no chat</span> : null}
                          <span className={styles.permTag} data-access={tool.access}>
                            {TOOL_ACCESS_LABEL[tool.access]}
                          </span>
                        </div>
                      </div>

                      {tool.description ? <p className={styles.toolDesc}>{tool.description}</p> : null}

                      <button
                        type="button"
                        className={styles.paramToggle}
                        aria-expanded={isExpanded}
                        aria-controls={panelId}
                        onClick={() => toggleToolParams(tool.slug)}
                      >
                        <span>{tool.params.length > 0 ? `Parâmetros (${tool.params.length})` : "Parâmetros"}</span>
                        <ChevronDown className={styles.paramChevron} {...detailIcon} />
                      </button>

                      {isExpanded ? (
                        <div id={panelId} className={styles.paramPanel}>
                          {tool.params.length === 0 ? (
                            <p className={styles.emptyParams}>Sem parâmetros.</p>
                          ) : (
                            <ul className={styles.paramList}>
                              {tool.params.map((param) => (
                                <li key={param.name} className={styles.paramItem}>
                                  <div className={styles.paramMeta}>
                                    <code className={styles.paramName}>{param.name}</code>
                                    <span className={styles.paramType}>{param.type}</span>
                                    <span className={styles.paramReq} data-required={param.required || undefined}>
                                      {param.required ? "obrigatório" : "opcional"}
                                    </span>
                                  </div>
                                  {param.description ? <p className={styles.paramDesc}>{param.description}</p> : null}
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
              {filteredTools.length > toolsShown ? (
                <button type="button" className={styles.moreTools} onClick={() => setToolsShown((shown) => shown + TOOLS_PAGE)}>
                  {moreToolsLabel(toolsShown, filteredTools.length)}
                </button>
              ) : null}
              </>
            )}
          </div>
        )}
      </DetailSection>
    </DetailFrame>
  );
}
