"use client";

import {
  ACCESS_KEY_NAME_MAX_LENGTH,
  ACCESS_KEY_VALIDITY_OPTIONS,
  type AccessKeySummary,
  type CreatedAccessKey,
  mcpSetups,
} from "@repo/contracts/access-key";
import { Check, Copy } from "lucide-react";
import Link from "next/link";
import { type FormEvent, type Ref, useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { BackLink, DetailFrame, DetailHeading, DetailMessage, DetailNav, DetailSection, detailIcon } from "@/components/detail/detail-parts";
import { CreationLimitError, createAccessKey, listAccessKeys, revokeAccessKey } from "@/lib/access-keys/access-keys-client";
import { createdLabel, expiryFrom, expiryLabel, isExpired, lastUsedLabel, waitLabel } from "@/lib/access-keys/labels";
import { ApiError } from "@/lib/api/authed-fetch";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { useReadOnly } from "@/lib/session/read-only-store";
import styles from "./access-keys.module.css";

type LoadState = "loading" | "ready" | "error" | "expired";

const LIST_FAILURE = "Não foi possível falar com o servidor. Confira a internet e tente de novo.";
const CREATE_FAILURE = "Não foi possível criar a chave. Confira a internet e tente de novo.";
const REVOKE_FAILURE = "Não foi possível revogar a chave. Ela continua valendo: tente de novo.";
const COPY_FAILURE = "Não foi possível copiar. Selecione o texto e copie à mão.";
const SESSION_EXPIRED = "Sua sessão venceu. Entre de novo para ver as suas chaves.";

const sessionExpired = (error: unknown) => error instanceof ApiError && error.status === 401;

/**
 * "Chaves de acesso" (Configurações > Chaves de acesso): a pessoa cria a chave que liga o agente dela ao MCP do app, copia a
 * chave e a configuração pronta, vê as suas chaves e revoga. A chave inteira só existe no estado desta tela, entre a criação
 * e o fechar: nunca no endereço, no armazenamento do navegador ou em log.
 */
export function AccessKeysScreen({ userId }: { userId: string }) {
  const readOnly = useReadOnly();
  const [state, setState] = useState<LoadState>("loading");
  const [keys, setKeys] = useState<AccessKeySummary[]>([]);
  const [mcpUrl, setMcpUrl] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedAccessKey | null>(null);
  const [name, setName] = useState("");
  const [validity, setValidity] = useState<string>(ACCESS_KEY_VALIDITY_OPTIONS[0].value);
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [revokeError, setRevokeError] = useState<string | null>(null);
  /** O que o leitor de tela anuncia (copiada, revogada). */
  const [announcement, setAnnouncement] = useState("");
  const [copied, setCopied] = useState<string | null>(null);
  const [copyFailed, setCopyFailed] = useState<string | null>(null);
  const creatingRef = useRef(false);
  const roundRef = useRef(0);
  const copyKeyRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const revokeButtons = useRef(new Map<string, HTMLButtonElement>());
  const cancelledRef = useRef<string | null>(null);

  const load = useCallback(async () => {
    const round = ++roundRef.current;
    try {
      const result = await listAccessKeys();
      if (round !== roundRef.current) return;
      setKeys(result.keys);
      setMcpUrl(result.mcpUrl);
      setListError(null);
      setState("ready");
    } catch (error) {
      if (round !== roundRef.current) return;
      if (sessionExpired(error)) return setState("expired");
      setListError(LIST_FAILURE);
      setState((current) => (current === "ready" ? current : "error"));
    }
  }, []);

  useEffect(() => {
    if (!readOnly) void load();
  }, [load, readOnly]);

  usePullRefresh(load, !readOnly);

  // Sair da pagina (inclusive para o cache de voltar do navegador) apaga a chave inteira antes de a tela ser guardada.
  useEffect(() => {
    const forget = () => flushSync(() => setCreated(null));
    window.addEventListener("pagehide", forget);
    return () => {
      window.removeEventListener("pagehide", forget);
      setCreated(null);
    };
  }, []);

  // A chave nova leva o foco ao botao que a copia, que o leitor de tela anuncia junto com o aviso.
  useEffect(() => {
    if (created) copyKeyRef.current?.focus();
  }, [created]);

  useEffect(() => {
    if (confirming) {
      cancelRef.current?.focus();
      return;
    }
    const cancelled = cancelledRef.current;
    cancelledRef.current = null;
    if (cancelled) revokeButtons.current.get(cancelled)?.focus();
  }, [confirming]);

  async function create(event: FormEvent) {
    event.preventDefault();
    if (creatingRef.current) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setFormError("Dê um nome para a chave.");
      nameRef.current?.focus();
      return;
    }
    creatingRef.current = true;
    setCreating(true);
    setFormError(null);
    setAnnouncement("");
    setCopied(null);
    setCopyFailed(null);
    const days = ACCESS_KEY_VALIDITY_OPTIONS.find((option) => option.value === validity)?.days ?? null;
    const expiresAt = expiryFrom(days);
    try {
      const result = await createAccessKey({ name: trimmed, ...(expiresAt ? { expiresAt } : {}) });
      const { key: _secret, ...summary } = result;
      setCreated(result);
      setKeys((current) => [summary, ...current]);
      setName("");
      setValidity(ACCESS_KEY_VALIDITY_OPTIONS[0].value);
      void load();
    } catch (error) {
      if (sessionExpired(error)) setState("expired");
      else if (error instanceof CreationLimitError) setFormError(`Você criou chaves demais em pouco tempo. Espere ${waitLabel(error.retryAfterSeconds)} e tente de novo.`);
      else setFormError(CREATE_FAILURE);
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }
  }

  async function revoke(key: AccessKeySummary) {
    setRevoking(key.id);
    setRevokeError(null);
    setAnnouncement("");
    try {
      await revokeAccessKey(key.id);
      setKeys((current) => current.filter((item) => item.id !== key.id));
      setCreated((current) => (current?.id === key.id ? null : current));
      setConfirming(null);
      setAnnouncement(`Chave ${key.name} revogada`);
      listRef.current?.focus();
      void load();
    } catch (error) {
      if (sessionExpired(error)) setState("expired");
      else setRevokeError(REVOKE_FAILURE);
    } finally {
      setRevoking(null);
    }
  }

  function cancelRevoke(id: string) {
    cancelledRef.current = id;
    setRevokeError(null);
    setConfirming(null);
  }

  function dismissCreated() {
    setCreated(null);
    setCopied(null);
    setCopyFailed(null);
    nameRef.current?.focus();
  }

  async function copy(target: string, value: string, done: string) {
    setAnnouncement("");
    setCopied(null);
    setCopyFailed(null);
    try {
      await navigator.clipboard.writeText(value);
      setCopied(target);
      setAnnouncement(done);
    } catch {
      setCopyFailed(target);
    }
  }

  const copyButton = ({ target, label, text = "Copiar", value, done, ...button }: {
    target: string; label: string; text?: string; value: string; done: string; ref?: Ref<HTMLButtonElement>; "aria-describedby"?: string;
  }) => (
    <>
      <button {...button} type="button" className={styles.action} data-primary aria-label={label} onClick={() => void copy(target, value, done)}>
        {copied === target ? <Check {...detailIcon} /> : <Copy {...detailIcon} />}
        {copied === target ? "Copiado" : text}
      </button>
      {copyFailed === target ? <p className={styles.notice} role="alert">{COPY_FAILURE}</p> : null}
    </>
  );

  const frame = { leadLabel: "Resumo das chaves de acesso", bodyLabel: "Criar e ver chaves" };
  const lead = (
    <div className={styles.headBlock}>
      <DetailNav label="Navegação das chaves de acesso" back={<BackLink href={`/${userId}`} label="Voltar" />} title="Configurações" />
      <DetailHeading eyebrow="MCP">Chaves de acesso</DetailHeading>
      <p className={styles.intro}>
        Uma chave de acesso liga o seu agente (Claude Code, Codex ou outro) a este app. Com ela, o agente lê e altera as suas
        tarefas, notas e projetos como se fosse você. Guarde a chave como uma senha.
      </p>
      <p role="status" className={styles.srOnly}>{announcement}</p>
    </div>
  );

  const unavailable = readOnly ? (
    <DetailMessage>Só quem entrou na própria conta vê as chaves de acesso.</DetailMessage>
  ) : state === "loading" ? (
    <DetailMessage>Carregando chaves…</DetailMessage>
  ) : state === "expired" ? (
    <>
      <DetailMessage alert>{SESSION_EXPIRED}</DetailMessage>
      <Link href="/" className={styles.action}>Entrar de novo</Link>
    </>
  ) : state === "error" ? (
    <>
      <DetailMessage alert>{LIST_FAILURE}</DetailMessage>
      <button type="button" className={styles.action} onClick={() => { setState("loading"); void load(); }}>Tentar de novo</button>
    </>
  ) : null;

  if (unavailable) return <DetailFrame {...frame} lead={lead}>{unavailable}</DetailFrame>;

  const setup = (
    <DetailSection title="Configuração pronta" labelId="chaves-configuracao">
      {mcpUrl === null ? (
        <p className={styles.empty}>O endereço do MCP não está configurado nesta instalação. Fale com quem cuida dela.</p>
      ) : (
        <>
          <p className={styles.intro}>
            {created
              ? "Escolha o seu agente e copie. A chave nova já vai dentro."
              : "Escolha o seu agente, copie e troque COLE_SUA_CHAVE_AQUI pela chave que você guardou."}
          </p>
          {mcpSetups(mcpUrl, created?.key ?? null).map((item) => (
            <div key={item.id} className={styles.setup}>
              <h3 className={styles.name}>{item.title}</h3>
              <p className={styles.hint}>{item.instruction}</p>
              <pre className={styles.code}>{item.text}</pre>
              {copyButton({ target: item.id, label: `Copiar configuração do ${item.title}`, value: item.text, done: `Configuração do ${item.title} copiada` })}
            </div>
          ))}
        </>
      )}
    </DetailSection>
  );

  return (
    <DetailFrame {...frame} lead={lead}>
      {listError ? <p className={styles.notice} role="alert">{listError}</p> : null}

      {created ? (
        <>
          <DetailSection title="Sua chave nova" labelId="chaves-nova">
            <p className={styles.warning} id="chaves-aviso">Copie agora: esta chave não será mostrada de novo.</p>
            <label className={styles.field}>
              <span>Chave nova</span>
              <input className={styles.secret} readOnly autoComplete="off" spellCheck={false} value={created.key} onFocus={(event) => event.currentTarget.select()} />
            </label>
            <div className={styles.buttons}>
              {copyButton({ target: "key", label: "Copiar chave", text: "Copiar chave", value: created.key, done: "Chave copiada", ref: copyKeyRef, "aria-describedby": "chaves-aviso" })}
              <button type="button" className={styles.action} onClick={dismissCreated}>Já guardei a chave</button>
            </div>
          </DetailSection>
          {setup}
        </>
      ) : null}

      <DetailSection title="Criar chave" labelId="chaves-criar">
        <form className={styles.form} aria-label="Criar chave" noValidate onSubmit={(event) => void create(event)}>
          <label className={styles.field}>
            <span>Nome da chave</span>
            <input ref={nameRef} value={name} maxLength={ACCESS_KEY_NAME_MAX_LENGTH} placeholder="Por exemplo: meu notebook" autoComplete="off" required onChange={(event) => setName(event.target.value)} />
          </label>
          <label className={styles.field}>
            <span>Validade</span>
            <select value={validity} onChange={(event) => setValidity(event.target.value)}>
              {ACCESS_KEY_VALIDITY_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          {formError ? <p className={styles.notice} role="alert">{formError}</p> : null}
          <button type="submit" className={styles.action} data-primary disabled={creating}>{creating ? "Criando…" : "Criar chave"}</button>
        </form>
      </DetailSection>

      <div ref={listRef} tabIndex={-1} className={styles.anchor}>
        <DetailSection title="Suas chaves" count={keys.length} labelId="chaves-lista">
          {keys.length === 0 ? <p className={styles.empty}>Você ainda não tem nenhuma chave. Crie a primeira para ligar o seu agente.</p> : (
            <ul className={styles.list}>
              {keys.map((key) => (
                <li key={key.id} className={styles.row}>
                  <div className={styles.text}>
                    <span className={styles.titleLine}>
                      <span className={styles.name}>{key.name}</span>
                      <span className={styles.alias}>termina em {key.lastFour}</span>
                    </span>
                    <span className={styles.facts}>
                      <span>{createdLabel(key.createdAt)}</span>
                      <span className={isExpired(key.expiresAt) ? styles.expired : undefined}>{expiryLabel(key.expiresAt)}</span>
                      <span>{lastUsedLabel(key.lastUsedAt)}</span>
                    </span>
                  </div>
                  {confirming === key.id ? (
                    <div className={styles.confirm}>
                      <p id={`revogar-${key.id}`}>Revogar “{key.name}”? O agente que usa esta chave para de funcionar na hora. Não dá para desfazer.</p>
                      {revokeError ? <p className={styles.notice} role="alert">{revokeError}</p> : null}
                      <div className={styles.buttons}>
                        <button type="button" className={styles.action} data-danger data-confirming="true" disabled={revoking !== null} aria-describedby={`revogar-${key.id}`} onClick={() => void revoke(key)}>
                          {revoking === key.id ? "Revogando…" : "Revogar agora"}
                        </button>
                        <button ref={cancelRef} type="button" className={styles.action} aria-describedby={`revogar-${key.id}`} onClick={() => cancelRevoke(key.id)}>Cancelar</button>
                      </div>
                    </div>
                  ) : (
                    <button
                      ref={(node) => { if (node) revokeButtons.current.set(key.id, node); else revokeButtons.current.delete(key.id); }}
                      type="button"
                      className={styles.action}
                      data-danger
                      disabled={revoking !== null}
                      aria-label={`Revogar ${key.name}`}
                      onClick={() => { setRevokeError(null); setConfirming(key.id); }}
                    >
                      Revogar
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </DetailSection>
      </div>

      {!created && keys.length > 0 ? setup : null}
    </DetailFrame>
  );
}
