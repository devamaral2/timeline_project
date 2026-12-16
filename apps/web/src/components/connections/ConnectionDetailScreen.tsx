"use client";

import type { ComposioConnectionDto, ComposioToolAccess, ComposioToolkitDetailDto } from "@repo/contracts";
import { ChevronDown, ExternalLink, Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { BackLink, DetailFrame, DetailMessage, DetailNav, DetailSection, detailIcon, detailStyles } from "@/components/detail/detail-parts";
import { ApiRequestError } from "@/lib/api/client-request";
import { deleteConnection, getConnectionToolkitDetail, startConnection } from "@/lib/api/connections";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { useReadOnly } from "@/lib/session/read-only-store";
import styles from "./connection-detail.module.css";
import {
  CONNECTION_FAILURE,
  CONNECTION_STATUS_LABEL,
  returnNotice,
  ToolkitLogo,
} from "./connection-shared";

type LoadState = "loading" | "ready" | "not_found" | "error";
type ToolFilterKey = "all" | ComposioToolAccess | "chat";

const TOOL_ACCESS_LABEL: Record<ComposioToolAccess, string> = {
  read: "LEITURA",
  write: "ESCRITA",
  send: "ENVIO",
};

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
  const [toolQuery, setToolQuery] = useState("");
  const [toolFilter, setToolFilter] = useState<ToolFilterKey>("all");
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});

  const load = useCallback(async () => {
    try {
      const result = await getConnectionToolkitDetail(slug);
      setDetail(result);
      setState("ready");
    } catch (error) {
      if (error instanceof ApiRequestError && error.kind === "not_found") {
        setState("not_found");
        return;
      }
      setState((current) => (current === "ready" ? current : "error"));
      setNotice({ ok: false, text: CONNECTION_FAILURE });
    }
  }, [slug]);

  useEffect(() => {
    setToolQuery("");
    setToolFilter("all");
    setExpandedTools({});
    void load();
    const back = returnNotice(window.location.search);
    if (back) {
      setNotice(back);
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, [load]);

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

  async function connect(toolkitSlug: string) {
    setBusy(`connect:${toolkitSlug}`);
    setNotice(null);
    try {
      const callbackUrl = `${window.location.origin}/${userId}/conexoes/${encodeURIComponent(toolkitSlug)}`;
      const { redirectUrl } = await startConnection(toolkitSlug, callbackUrl);
      window.location.assign(redirectUrl);
    } catch {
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
    } catch {
      setNotice({ ok: false, text: "Não foi possível desconectar. Tente novamente." });
    } finally {
      setBusy(null);
      setConfirmingId(null);
    }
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
        {state === "not_found" ? (
          <DetailMessage>Serviço não encontrado ou Composio não configurado neste servidor.</DetailMessage>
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

  const docEntries = [
    { label: "Documentação oficial do MCP", href: detail.docs.composioMcpUrl },
    { label: "Documentação do serviço no Composio", href: detail.docs.composioToolkitUrl },
    ...(detail.docs.serviceAppUrl ? [{ label: `Site oficial de ${detail.name}`, href: detail.docs.serviceAppUrl }] : []),
  ];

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

      <DetailSection title="Documentação oficial" labelId="conexao-docs">
        <ul className={styles.list}>
          {docEntries.map((entry) => (
            <li key={entry.href} className={styles.docRow}>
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
                onChange={(event) => setToolQuery(event.target.value)}
              />
            </label>

            <fieldset className={styles.filterBar} aria-label="Filtrar ferramentas por acesso">
              {filterButtons.map((btn) => (
                <button
                  key={btn.key}
                  type="button"
                  className={styles.filterBtn}
                  aria-pressed={toolFilter === btn.key}
                  onClick={() => setToolFilter(btn.key)}
                >
                  {btn.label}
                </button>
              ))}
            </fieldset>

            {filteredTools.length === 0 ? (
              <p className={styles.emptyTools}>Nenhuma ferramenta corresponde ao filtro.</p>
            ) : (
              <ul className={styles.list}>
                {filteredTools.map((tool) => {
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
            )}
          </div>
        )}
      </DetailSection>
    </DetailFrame>
  );
}
