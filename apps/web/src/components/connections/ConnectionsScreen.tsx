"use client";

import type { ComposioConnectionDto, ComposioConnectionStatus, ComposioToolkitDto } from "@repo/contracts";
import { Plug, Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { BackLink, DetailFrame, DetailHeading, DetailMessage, DetailNav, DetailSection, detailIcon } from "@/components/detail/detail-parts";
import { deleteConnection, listConnections, searchConnectionToolkits, startConnection } from "@/lib/api/connections";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { useReadOnly } from "@/lib/session/read-only-store";
import styles from "./connections.module.css";

type LoadState = "loading" | "ready" | "unconfigured" | "error";

const SEARCH_DELAY_MS = 300;
const FAILURE = "Não foi possível falar com o servidor. Tente novamente.";

const STATUS_LABEL: Record<ComposioConnectionStatus, string> = {
  ACTIVE: "Conectada",
  EXPIRED: "Expirada — reconecte",
  FAILED: "Falhou — reconecte",
  INACTIVE: "Desativada — reconecte",
};

/** O que o Composio manda de volta no `callbackUrl`: `status=success` ou `status=failed`. */
export function returnNotice(search: string): { ok: boolean; text: string } | null {
  const status = new URLSearchParams(search).get("status");
  if (status === "success") return { ok: true, text: "Conta conectada." };
  if (status === "failed") return { ok: false, text: "A conexão não foi concluída. Tente de novo." };
  return null;
}

/** O logo do serviço, ou a inicial quando o Composio não tem um. */
function ToolkitLogo({ toolkit }: { toolkit: ComposioToolkitDto }) {
  if (toolkit.logo) {
    // biome-ignore lint/performance/noImgElement: logo externo do Composio, sem passar pelo otimizador do Next.
    return <img className={styles.logo} src={toolkit.logo} alt="" width={32} height={32} loading="lazy" />;
  }
  return <span className={styles.logo} data-initial aria-hidden>{toolkit.name.slice(0, 1).toUpperCase()}</span>;
}

/**
 * "Conexões" (Configurações > Conexões): as contas de serviços externos que a pessoa liga no Composio para os agentes
 * usarem. Conectar leva ao Connect Link do Composio, que devolve a pessoa a esta tela com `status=success|failed`.
 * Desconectar pede confirmação no próprio botão.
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

  const load = useCallback(async () => {
    try {
      const result = await listConnections();
      setConnections(result.connections);
      setState(result.configured ? "ready" : "unconfigured");
    } catch {
      setState((current) => (current === "ready" ? current : "error"));
      setNotice({ ok: false, text: FAILURE });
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

  usePullRefresh(load);

  useEffect(() => {
    if (state !== "ready") return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      searchConnectionToolkits(query).then(
        (found) => { if (!cancelled) { setToolkits(found); setSearchFailed(false); } },
        () => { if (!cancelled) setSearchFailed(true); },
      );
    }, query ? SEARCH_DELAY_MS : 0);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [query, state]);

  const connectedSlugs = useMemo(() => new Set(connections.map((connection) => connection.toolkit.slug)), [connections]);

  async function connect(slug: string) {
    setBusy(slug);
    setNotice(null);
    try {
      const { redirectUrl } = await startConnection(slug, `${window.location.origin}/${userId}/conexoes`);
      window.location.assign(redirectUrl);
    } catch {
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
    } catch {
      setNotice({ ok: false, text: "Não foi possível desconectar. Tente novamente." });
    } finally {
      setBusy(null);
      setConfirming(null);
    }
  }

  const frame = { leadLabel: "Resumo das conexões", bodyLabel: "Contas conectadas e serviços" };
  const lead = (
    <>
      <DetailNav label="Navegação das conexões" back={<BackLink href={`/${userId}`} label="Voltar" />} title="Configurações" />
      <DetailHeading eyebrow="Composio">Conexões</DetailHeading>
      <p className={styles.intro}>Ligue suas contas de serviços externos para os agentes usarem. A autorização acontece no Composio; o app nunca vê a sua senha.</p>
    </>
  );

  if (state !== "ready") {
    return (
      <DetailFrame {...frame} lead={lead}>
        {state === "unconfigured" ? <DetailMessage>O Composio não está configurado neste servidor: falta a chave do projeto (COMPOSIO_API_KEY).</DetailMessage>
          : state === "error" ? <DetailMessage alert>Não foi possível carregar as conexões. Tente novamente.</DetailMessage>
          : <DetailMessage>Carregando conexões…</DetailMessage>}
      </DetailFrame>
    );
  }

  return (
    <DetailFrame {...frame} lead={lead}>
      {notice ? <p role={notice.ok ? "status" : "alert"} className={styles.notice} data-ok={notice.ok || undefined}>{notice.text}</p> : null}

      <DetailSection title="Conectadas" count={connections.length} labelId="conexoes-conectadas">
        {connections.length === 0 ? <p className={styles.empty}>Nenhuma conta conectada ainda.</p> : (
          <ul className={styles.list}>
            {connections.map((connection) => (
              <li key={connection.id} className={styles.row}>
                <ToolkitLogo toolkit={connection.toolkit} />
                <span className={styles.text}>
                  <span className={styles.name}>{connection.toolkit.name}</span>
                  <span className={styles.sub} data-status={connection.status}>
                    {connection.alias ? `${connection.alias} · ` : ""}{STATUS_LABEL[connection.status]}
                  </span>
                </span>
                {readOnly ? null : (
                  <span className={styles.actions}>
                    {connection.status === "ACTIVE" ? null : (
                      <button type="button" className={styles.action} disabled={busy !== null} onClick={() => void connect(connection.toolkit.slug)}>Reconectar</button>
                    )}
                    <button
                      type="button"
                      className={styles.action}
                      data-danger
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
        <DetailSection title="Adicionar conexão" labelId="conexoes-adicionar">
          <label className={styles.field}>
            <Search {...detailIcon} />
            <input
              type="search"
              value={query}
              placeholder="Buscar serviço (Gmail, GitHub, Notion…)"
              aria-label="Buscar serviço"
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          {searchFailed ? <p className={styles.empty} role="alert">{FAILURE}</p>
            : toolkits === null ? <p className={styles.empty}>Carregando serviços…</p>
            : toolkits.length === 0 ? <p className={styles.empty}>Nenhum serviço encontrado.</p>
            : (
              <ul className={styles.list}>
                {toolkits.map((toolkit) => (
                  <li key={toolkit.slug} className={styles.row}>
                    <ToolkitLogo toolkit={toolkit} />
                    <span className={styles.text}>
                      <span className={styles.name}>{toolkit.name}</span>
                      {toolkit.description ? <span className={styles.sub}>{toolkit.description}</span> : null}
                    </span>
                    <span className={styles.actions}>
                      <button type="button" className={styles.action} data-primary disabled={busy !== null} onClick={() => void connect(toolkit.slug)}>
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
