"use client";

import type { ComposioConnectionDto, ComposioKeyFormDto, ComposioToolkitDto } from "@repo/contracts";
import { Plug, Search } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BackLink, DetailFrame, DetailHeading, DetailMessage, DetailNav, DetailSection, detailIcon } from "@/components/detail/detail-parts";
import { deleteConnection, listConnections, searchConnectionToolkits, startConnection } from "@/lib/api/connections";
import { SERVICE_KEY_TEXTS } from "@/lib/connections/service-key-texts";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { PROVIDERS_TEXTS } from "@/lib/providers/texts";
import { useReadOnly } from "@/lib/session/read-only-store";
import { ComposioKeySection } from "./composio-key-section";
import { ComposioKeySetup } from "./composio-key-setup";
import {
  CONNECTION_FAILURE,
  CONNECTION_STATUS_LABEL,
  isKeyMissing,
  returnNotice,
  safeHttpUrl,
  ToolkitLogo,
} from "./connection-shared";
import styles from "./connections.module.css";
import { ServiceKeyDialog } from "./service-key-form";

export { returnNotice };

type LoadState = "loading" | "ready" | "unconfigured" | "error";

const SEARCH_DELAY_MS = 300;

/**
 * "Conexões" (Configurações > Conexões): as contas de serviços externos que a pessoa liga no Composio para os agentes
 * usarem. Segue a gramática Editorial Caderno: raios secos (0–4px), fios de 1px, busca por traço inferior e linhas
 * clicáveis para a tela de detalhe sem disparar os botões de ação.
 */
export function ConnectionsScreen({ userId }: { userId: string }) {
  const readOnly = useReadOnly();
  const [state, setState] = useState<LoadState>("loading");
  const [connections, setConnections] = useState<ComposioConnectionDto[]>([]);
  const [query, setQuery] = useState("");
  const [toolkits, setToolkits] = useState<ComposioToolkitDto[] | null>(null);
  const [searchFailed, setSearchFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  /** O serviço sem login cuja chave o modal está pedindo. */
  const [asking, setAsking] = useState<{ toolkit: ComposioToolkitDto; form: ComposioKeyFormDto } | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const mountedRef = useRef(true);
  // A vez da leitura das contas; desconectar tambem avanca, para a resposta de uma leitura anterior nao trazer a conta de volta.
  const loadIdRef = useRef(0);
  // Avanca a cada pull-refresh: o catalogo busca de novo com a mesma consulta, inclusive depois de uma busca que falhou.
  const [catalogRound, setCatalogRound] = useState(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    const loadId = ++loadIdRef.current;
    try {
      const result = await listConnections();
      if (!mountedRef.current || loadId !== loadIdRef.current) return;
      setConnections(result.connections);
      setState(result.configured ? "ready" : "unconfigured");
    } catch {
      if (!mountedRef.current || loadId !== loadIdRef.current) return;
      setState((current) => (current === "ready" ? current : "error"));
      setNotice({ ok: false, text: CONNECTION_FAILURE });
    }
  }, []);

  useEffect(() => {
    void load();
    // A volta do Composio: o aviso aparece uma vez e o endereço fica limpo.
    const back = returnNotice(window.location.search);
    if (back) {
      setNotice(back);
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, [load]);

  const refresh = useCallback(async () => {
    setCatalogRound((round) => round + 1);
    await load();
  }, [load]);

  usePullRefresh(refresh);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `catalogRound` so pede a mesma busca de novo no pull-refresh.
  useEffect(() => {
    if (state !== "ready") return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      searchConnectionToolkits(query).then(
        (found) => { if (!cancelled) { setToolkits(found); setSearchFailed(false); } },
        (error) => {
          if (cancelled) return;
          // A chave deixou de valer depois da leitura das contas: a carga nova mostra o que falta.
          if (isKeyMissing(error)) void load();
          else setSearchFailed(true);
        },
      );
    }, query ? SEARCH_DELAY_MS : 0);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [query, state, catalogRound, load]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      if (!searchInputRef.current) return;
      event.preventDefault();
      searchInputRef.current.focus();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const connectedSlugs = useMemo(() => new Set(connections.map((connection) => connection.toolkit.slug)), [connections]);
  const activeCount = useMemo(() => connections.filter((connection) => connection.status === "ACTIVE").length, [connections]);
  const expiredConnections = useMemo(() => connections.filter((connection) => connection.status !== "ACTIVE"), [connections]);

  async function connect(toolkit: ComposioToolkitDto) {
    const { slug } = toolkit;
    setBusy(slug);
    setNotice(null);
    try {
      const next = await startConnection(slug, `${window.location.origin}/${userId}/conexoes`);
      if (next.kind === "key") {
        setAsking({ toolkit, form: next.form });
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

  async function disconnect(connection: ComposioConnectionDto) {
    if (confirming !== connection.id) {
      setConfirming(connection.id);
      return;
    }
    setBusy(connection.id);
    setNotice(null);
    try {
      await deleteConnection(connection.id);
      setConnections((current) => current.filter((item) => item.id !== connection.id));
      setNotice({ ok: true, text: `${connection.toolkit.name} desconectado.` });
      // Rele do servidor: a carga nova passa a vez a frente das leituras pendentes, que ficam velhas.
      void load();
    } catch (error) {
      if (isKeyMissing(error)) void load();
      setNotice({ ok: false, text: "Não foi possível desconectar. Tente novamente." });
    } finally {
      setBusy(null);
      setConfirming(null);
    }
  }

  const closeKeyDialog = useCallback(() => setAsking(null), []);

  function keySaved(toolkit: ComposioToolkitDto) {
    setAsking(null);
    setNotice({ ok: true, text: SERVICE_KEY_TEXTS.saved(toolkit.name) });
    void load();
  }

  /** Sem a chave, as contas e o catálogo do projeto dela saem da tela, que volta a pedir uma. */
  function keyRemoved() {
    loadIdRef.current += 1;
    setConnections([]);
    setToolkits(null);
    setQuery("");
    setNotice({ ok: true, text: PROVIDERS_TEXTS.removed("do Composio") });
    setState("unconfigured");
  }

  function keyReady() {
    setNotice(null);
    void load();
  }

  const frame = { leadLabel: "Resumo das conexões", bodyLabel: "Contas conectadas e serviços" };
  const lead = (
    <div className={styles.headBlock}>
      <DetailNav label="Navegação das conexões" back={<BackLink href={`/${userId}`} label="Voltar" />} title="Configurações" />
      <div className={styles.headRow}>
        <DetailHeading eyebrow="Composio">Conexões</DetailHeading>
        {state === "ready" ? (
          <span className={styles.ledger}>
            <strong>{activeCount} {activeCount === 1 ? "ativa" : "ativas"}</strong>
            {expiredConnections.length > 0 ? (
              <>
                {" · "}
                <span className={styles.warn}>
                  {expiredConnections.length} {expiredConnections.length === 1 ? "expirada" : "expiradas"}
                </span>
              </>
            ) : null}
          </span>
        ) : null}
      </div>
      <p className={styles.intro}>Contas externas autorizadas para o agente usar quando você pedir. O login acontece no Composio, sem o app ver a sua senha; a chave de um serviço sem login também fica guardada lá.</p>
    </div>
  );

  if (state !== "ready") {
    return (
      <DetailFrame {...frame} lead={lead}>
        {state === "unconfigured" && notice?.ok ? <p role="status" className={styles.notice} data-ok>{notice.text}</p> : null}
        {state === "unconfigured" ? <ComposioKeySetup onReady={keyReady} />
          : state === "error" ? <DetailMessage alert>Não foi possível carregar as conexões. Tente novamente.</DetailMessage>
          : <DetailMessage>Carregando conexões…</DetailMessage>}
      </DetailFrame>
    );
  }

  const firstExpired = expiredConnections[0];

  return (
    <DetailFrame {...frame} lead={lead}>
      {notice ? <p role={notice.ok ? "status" : "alert"} className={styles.notice} data-ok={notice.ok || undefined}>{notice.text}</p> : null}
      {asking ? (
        <ServiceKeyDialog
          service={asking.toolkit}
          form={asking.form}
          hasAccount={connectedSlugs.has(asking.toolkit.slug)}
          onClose={closeKeyDialog}
          onSaved={() => keySaved(asking.toolkit)}
          onKeyMissing={() => {
            setAsking(null);
            void load();
          }}
        />
      ) : null}

      {firstExpired ? (
        <div className={styles.alertStrip} role="alert">
          <p>
            <strong>{firstExpired.toolkit.name}</strong> precisa de nova autorização para voltar a funcionar no chat.
          </p>
          {readOnly ? null : (
            <button
              type="button"
              className={styles.action}
              data-danger
              disabled={busy !== null}
              onClick={() => void connect(firstExpired.toolkit)}
            >
              {busy === firstExpired.toolkit.slug ? "Abrindo…" : "Reconectar"}
            </button>
          )}
        </div>
      ) : null}

      {readOnly ? null : <ComposioKeySection onChanged={() => void refresh()} onRemoved={keyRemoved} />}

      <DetailSection title="Conectadas" count={connections.length} labelId="conexoes-conectadas">
        {connections.length === 0 ? <p className={styles.empty}>Nenhuma conta ligada ainda.</p> : (
          <ul className={styles.list}>
            {connections.map((connection) => (
              <li key={connection.id} className={styles.row}>
                <Link
                  href={`/${userId}/conexoes/${encodeURIComponent(connection.toolkit.slug)}`}
                  className={styles.rowLink}
                  aria-label={`Ver detalhes de ${connection.toolkit.name}`}
                >
                  <ToolkitLogo toolkit={connection.toolkit} className={styles.logo} />
                  <span className={styles.text}>
                    <span className={styles.titleLine}>
                      <span className={styles.name}>{connection.toolkit.name}</span>
                      {connection.alias ? <span className={styles.alias}>{connection.alias}</span> : null}
                    </span>
                    <span className={styles.statusInline} data-status={connection.status}>
                      <span className={styles.statusMark} aria-hidden="true" />
                      {CONNECTION_STATUS_LABEL[connection.status]}
                    </span>
                  </span>
                  <span className={styles.cue} aria-hidden="true">›</span>
                </Link>
                {readOnly ? null : (
                  <span className={styles.actions}>
                    {connection.status === "ACTIVE" ? null : (
                      <button
                        type="button"
                        className={styles.action}
                        data-primary
                        disabled={busy !== null}
                        onClick={() => void connect(connection.toolkit)}
                      >
                        {busy === connection.toolkit.slug ? "Abrindo…" : "Reconectar"}
                      </button>
                    )}
                    <button
                      type="button"
                      className={styles.action}
                      data-danger
                      data-confirming={confirming === connection.id || undefined}
                      disabled={busy !== null}
                      aria-label={confirming === connection.id ? `Confirmar desconexão de ${connection.toolkit.name}` : `Desconectar ${connection.toolkit.name}`}
                      onClick={() => void disconnect(connection)}
                      onBlur={() => setConfirming((current) => (current === connection.id ? null : current))}
                    >
                      {busy === connection.id ? "Desconectando…" : confirming === connection.id ? "Confirmar" : "Desconectar"}
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </DetailSection>

      {readOnly ? null : (
        <DetailSection title="Adicionar serviço" labelId="conexoes-adicionar">
          <label className={styles.underlineSearch}>
            <Search {...detailIcon} />
            <input
              ref={searchInputRef}
              type="search"
              value={query}
              placeholder="Filtrar serviço (Gmail, Notion, Calendar…)"
              aria-label="Filtrar serviço"
              onChange={(event) => setQuery(event.target.value)}
            />
            <span className={styles.keyHint} aria-hidden="true">/</span>
          </label>
          {searchFailed ? <p className={styles.empty} role="alert">{CONNECTION_FAILURE}</p>
            : toolkits === null ? <p className={styles.empty}>Carregando serviços…</p>
            : toolkits.length === 0 ? <p className={styles.empty}>Nenhum serviço encontrado.</p>
            : (
              <ul className={styles.list}>
                {toolkits.map((toolkit) => (
                  <li key={toolkit.slug} className={styles.row}>
                    <Link
                      href={`/${userId}/conexoes/${encodeURIComponent(toolkit.slug)}`}
                      className={styles.rowLink}
                      aria-label={`Ver detalhes de ${toolkit.name}`}
                    >
                      <ToolkitLogo toolkit={toolkit} className={styles.logo} />
                      <span className={styles.text}>
                        <span className={styles.name}>{toolkit.name}</span>
                        {toolkit.description ? <span className={styles.sub}>{toolkit.description}</span> : null}
                      </span>
                      <span className={styles.cue} aria-hidden="true">›</span>
                    </Link>
                    <span className={styles.actions}>
                      <button
                        type="button"
                        className={styles.action}
                        data-primary
                        disabled={busy !== null}
                        onClick={() => void connect(toolkit)}
                      >
                        <Plug {...detailIcon} />
                        {busy === toolkit.slug ? "Abrindo…" : connectedSlugs.has(toolkit.slug) ? "Outra conta" : "Conectar"}
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
        </DetailSection>
      )}
    </DetailFrame>
  );
}
