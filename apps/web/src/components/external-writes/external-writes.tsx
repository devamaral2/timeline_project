"use client";

import type { ExternalWriteFieldDto, ExternalWriteRequestDto } from "@repo/contracts";
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { ApiRequestError } from "@/lib/api/client-request";
import { RepositoryConfirmationError } from "@/lib/api/external-repositories";
import { allowExternalWrite, approveExternalWrite, type ExternalWriteFilter, listExternalWrites, rejectExternalWrite } from "@/lib/api/external-writes";
import {
  alwaysAllowHint, DECISION_FAILED_TEXT, eyebrowText, isLongValue, LOAD_FAILED_TEXT, NOTHING_ALLOWED_TEXT,
  READ_OUTSIDE_WARNING, REPOSITORY_WARNINGS, statusText,
} from "@/lib/external-writes/texts";
import styles from "./external-writes.module.css";

/**
 * O pedido de aprovação de uma escrita num serviço externo com a chave da pessoa (ADR 0095), na conversa e no detalhe da
 * execução. Tudo o que o cartão diz é montado pelo código do worker a partir dos parâmetros e aparece como texto puro, sem
 * markdown: o que está ali é o que vai ser enviado.
 */

const POLL_MS = 1500;
const ignore = () => {};

const running = (request: ExternalWriteRequestDto) => request.status === "approved" || request.status === "executing";

/** Ainda há o que acontecer: a decisão da pessoa ou a execução. */
const open = (request: ExternalWriteRequestDto) => request.status === "pending" || running(request);

/**
 * Chama `onSettled` uma vez para cada execução cujos pedidos estavam em aberto nesta tela e acabaram todos: é quando o
 * worker abre o turno que continua a conversa. `kept`: a lembrança dos que estavam em aberto, para a tela que desmonta e
 * remonta quem os lê.
 */
export function useSettledRuns(requests: readonly ExternalWriteRequestDto[], onSettled: (runId: string) => void, kept?: RefObject<Set<string>>) {
  const own = useRef(new Set<string>());
  const waiting = kept ?? own;
  useEffect(() => {
    for (const request of requests) if (open(request)) waiting.current.add(request.runId);
    for (const runId of waiting.current) {
      const mine = requests.filter((request) => request.runId === runId);
      if (mine.length === 0 || mine.some(open)) continue;
      waiting.current.delete(runId);
      onSettled(runId);
    }
  }, [requests, onSettled, waiting]);
}

/** `allow`: "sempre permitir neste repositório"; `allow-confirmed`: o mesmo, com o aviso do repositório público lido. */
export type ExternalWriteDecision = "approve" | "reject" | "allow" | "allow-confirmed";

const SEND: Record<ExternalWriteDecision, (requestId: string) => Promise<ExternalWriteRequestDto>> = {
  approve: approveExternalWrite,
  reject: rejectExternalWrite,
  allow: (requestId) => allowExternalWrite(requestId),
  "allow-confirmed": (requestId) => allowExternalWrite(requestId, true),
};

export interface ExternalWrites {
  requests: readonly ExternalWriteRequestDto[];
  failed: boolean;
  reload(): Promise<void>;
  /**
   * Lança quando a resposta não foi registrada (`RepositoryConfirmationError`: falta o aviso do repositório público). A que já
   * tinha sido decidida em outro lugar é relida e volta como `"stale"`.
   */
  decide(request: ExternalWriteRequestDto, decision: ExternalWriteDecision): Promise<"stale" | undefined>;
}

export interface UseExternalWritesOptions {
  /** Relê quando ela muda. */
  refreshKey?: string;
  /** Há quem espere a pessoa aqui: só então a falha ao ler aparece. */
  expected?: boolean;
  pollMs?: number;
}

type State = { key: string; requests: readonly ExternalWriteRequestDto[]; failed: boolean };

/**
 * A leitura nova, ou o estado como está quando ela não muda o que a tela mostra: redesenhar a conversa à toa refaz as
 * respostas lidas como markdown.
 */
function settled(current: State, next: State): State {
  const nothing = !next.failed && !current.failed && next.requests.length === 0 && current.requests.length === 0;
  const same = current.key === next.key && current.failed === next.failed && JSON.stringify(current.requests) === JSON.stringify(next.requests);
  return nothing || same ? current : next;
}

/** Os pedidos de uma execução ou conversa; o que está executando é relido até acabar. */
export function useExternalWrites(filter: ExternalWriteFilter | undefined, { refreshKey = "", expected = false, pollMs = POLL_MS }: UseExternalWritesOptions = {}): ExternalWrites {
  const key = filter ? JSON.stringify(filter) : "";
  const [state, setState] = useState<State>({ key: "", requests: [], failed: false });
  // Uma resposta não desfaz outra mais nova nem uma decisão: a que saiu antes dela traria o pedido como estava.
  const sent = useRef(0);
  const applied = useRef(0);

  const reload = useCallback(async () => {
    if (!key) return;
    sent.current += 1;
    const mine = sent.current;
    const take = (next: (current: State) => State) => {
      if (mine < applied.current) return;
      applied.current = mine;
      setState((current) => settled(current, next(current)));
    };
    try {
      const requests = await listExternalWrites(JSON.parse(key) as ExternalWriteFilter);
      take(() => ({ key, requests, failed: false }));
    } catch {
      // Sem ninguém esperando, o que já se tinha fica, e a próxima mudança lê de novo.
      if (expected) take((current) => ({ key, requests: current.key === key ? current.requests : [], failed: true }));
    }
  }, [key, expected]);

  useEffect(() => {
    void refreshKey;
    void reload();
  }, [reload, refreshKey]);

  const current = state.key === key;
  const executing = state.key === key && state.requests.some(running);
  useEffect(() => {
    if (!executing) return;
    const timer = window.setInterval(() => void reload(), pollMs);
    return () => window.clearInterval(timer);
  }, [executing, reload, pollMs]);

  const decide = useCallback(async (request: ExternalWriteRequestDto, decision: ExternalWriteDecision) => {
    try {
      const decided = await SEND[decision](request.id);
      sent.current += 1;
      applied.current = sent.current;
      setState((previous) => ({ ...previous, requests: previous.requests.map((item) => (item.id === decided.id ? decided : item)) }));
    } catch (error) {
      if (!(error instanceof ApiRequestError && error.kind === "conflict")) throw error;
      await reload();
      return "stale";
    }
  }, [reload]);

  return { requests: current ? state.requests : [], failed: current && state.failed, reload, decide };
}

const PENDING: ExternalWriteFilter = { pending: true };

/**
 * Os pedidos que esperam a pessoa, para as listas de execuções dizerem onde há um, também na que já terminou. `refreshKey`:
 * vazio enquanto a lista não chegou (nada se lê); quando muda, os pedidos são relidos.
 */
export function usePendingApprovals(refreshKey: string) {
  return useExternalWrites(refreshKey ? PENDING : undefined, { refreshKey });
}

/** A falha ao ler os pedidos, para onde a pessoa está esperando um. */
export function ExternalWritesFailure({ onRetry }: { onRetry: () => void }) {
  return (
    <div className={styles.loadFailure}>
      <p role="alert">{LOAD_FAILED_TEXT}</p>
      <button type="button" className={styles.secondary} onClick={onRetry}>Tentar de novo</button>
    </div>
  );
}

export function ExternalWriteCard({ request, onDecide }: { request: ExternalWriteRequestDto; onDecide: ExternalWrites["decide"] }) {
  const [deciding, setDeciding] = useState(false);
  const [failed, setFailed] = useState(false);
  const [warning, setWarning] = useState<RepositoryConfirmationError["reason"]>();
  const [nothingAllowed, setNothingAllowed] = useState(false);

  async function decide(decision: ExternalWriteDecision) {
    setDeciding(true);
    setFailed(false);
    try {
      const outcome = await onDecide(request, decision);
      setWarning(undefined);
      setNothingAllowed(outcome === "stale" && decision.startsWith("allow"));
    } catch (error) {
      if (error instanceof RepositoryConfirmationError) setWarning(error.reason);
      else setFailed(true);
    } finally {
      setDeciding(false);
    }
  }

  const { alwaysAllow } = request;
  return (
    <article className={styles.card} data-status={request.status} aria-label={request.action}>
      <p className={styles.eyebrow}>{eyebrowText(request.service)}</p>
      <p className={styles.action}>{request.action}</p>
      {request.readOutside ? (
        <p className={styles.warning}>{READ_OUTSIDE_WARNING}</p>
      ) : null}
      <dl className={styles.fields}>
        {request.fields.map((field, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: os campos do cartão não mudam.
          <Field key={index} field={field} />
        ))}
      </dl>
      {request.status !== "pending" ? (
        <p className={styles.status} role="status">{statusText(request.status, request.detail, request.service)}</p>
      ) : warning ? (
        <>
          <p className={styles.warning} role="alert">{REPOSITORY_WARNINGS[warning]}</p>
          <div className={styles.actions}>
            <button type="button" className={styles.primary} disabled={deciding} onClick={() => void decide("allow-confirmed")}>Liberar mesmo assim</button>
            <button type="button" className={styles.secondary} disabled={deciding} onClick={() => setWarning(undefined)}>Cancelar</button>
          </div>
        </>
      ) : (
        <>
          <div className={styles.actions}>
            <button type="button" className={styles.primary} disabled={deciding} onClick={() => void decide("approve")}>Aprovar</button>
            <button type="button" className={styles.secondary} disabled={deciding} onClick={() => void decide("reject")}>Recusar</button>
            {alwaysAllow ? (
              <button type="button" className={styles.secondary} disabled={deciding} onClick={() => void decide("allow")}>Sempre permitir neste repositório</button>
            ) : null}
          </div>
          {alwaysAllow ? (
            <p className={styles.hint}>
              {alwaysAllowHint(alwaysAllow)}
            </p>
          ) : null}
        </>
      )}
      {request.detail ? <pre className={styles.detail}>{request.detail}</pre> : null}
      {nothingAllowed && request.status !== "expired" ? <p className={styles.failure} role="alert">{NOTHING_ALLOWED_TEXT}</p> : null}
      {failed ? <p className={styles.failure} role="alert">{DECISION_FAILED_TEXT}</p> : null}
    </article>
  );
}

function Field({ field }: { field: ExternalWriteFieldDto }) {
  const [expanded, setExpanded] = useState(false);
  const long = isLongValue(field.value);
  return (
    <div className={styles.field}>
      <dt>{field.label}</dt>
      <dd>
        <pre className={styles.value} data-collapsed={long && !expanded ? "true" : undefined}>{field.value}</pre>
        {long ? (
          <button type="button" className={styles.expand} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? "Ver menos" : "Ver tudo"}
          </button>
        ) : null}
      </dd>
    </div>
  );
}

/** Os cartões de uma execução, no detalhe dela. `waiting`: ela espera a pessoa, e a falha ao ler aparece. */
export function RunExternalWrites({ runId, refreshKey, waiting = false, pollMs, onSettled = ignore }: {
  runId: string; refreshKey?: string; waiting?: boolean; pollMs?: number;
  /** Os pedidos em aberto nesta tela acabaram (`useSettledRuns`). */
  onSettled?: (runId: string) => void;
}) {
  const writes = useExternalWrites({ runId }, { refreshKey, expected: waiting, pollMs });
  useSettledRuns(writes.requests, onSettled);
  return <ExternalWriteCards writes={writes} />;
}

/** Os cartões de uma leitura que a tela já faz, ou a falha dela. */
export function ExternalWriteCards({ writes }: { writes: ExternalWrites }) {
  if (writes.failed && writes.requests.length === 0) return <ExternalWritesFailure onRetry={() => void writes.reload()} />;
  return writes.requests.map((request) => <ExternalWriteCard key={request.id} request={request} onDecide={writes.decide} />);
}

/** Os cartões de um turno, como um item da conversa; sem pedido, nada. */
export function TurnExternalWrites({ requests, onDecide }: { requests: readonly ExternalWriteRequestDto[]; onDecide: ExternalWrites["decide"] }) {
  if (requests.length === 0) return null;
  return (
    <li className={styles.turn}>
      {requests.map((request) => <ExternalWriteCard key={request.id} request={request} onDecide={onDecide} />)}
    </li>
  );
}
