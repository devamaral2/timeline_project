"use client";

import { isSuccessAgentStatus, type RequestDto } from "@repo/contracts";
import { useState } from "react";
import { DetailMessage, DetailSection } from "@/components/detail/detail-parts";
import { ChatAnswer } from "@/components/hub/chat-answer";
import { QueryResult } from "@/components/hub/process-answer";
import { cancelRequest } from "@/lib/api/requests";
import { isOpenRun } from "@/lib/tasks/scheduled-task";
import styles from "./agent-task-detail.module.css";

/** O que só o detalhe de uma execução agendada tem: a resposta à instrução e o cancelamento. */

/** A seção "Resposta": o texto da IA e as linhas da consulta, quando houve uma. A execução que não terminou bem não responde. */
export function ScheduledRunAnswerSection({ request }: { request: RequestDto }) {
  if (!isSuccessAgentStatus(request.status)) return null;
  const result = request.steps.find((step) => step.result)?.result;
  if (!request.message && !result) return null;

  return (
    <DetailSection title="Resposta" labelId="run-answer">
      {request.message ? <div className={styles.answer}><ChatAnswer text={request.message} /></div> : null}
      {result ? <QueryResult result={result} /> : null}
    </DetailSection>
  );
}

/** "Cancelar execução", enquanto ela está aberta. */
export function ScheduledRunCancel({ request, onCancelled }: { request: RequestDto; onCancelled: (view: RequestDto) => void }) {
  const [cancelling, setCancelling] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!isOpenRun(request.status)) return null;

  async function cancel() {
    setCancelling(true);
    setFailed(false);
    try {
      onCancelled(await cancelRequest(request.id));
    } catch {
      setFailed(true);
    } finally {
      setCancelling(false);
    }
  }

  return (
    <>
      {failed ? <DetailMessage alert>Não foi possível cancelar a execução. Tente novamente.</DetailMessage> : null}
      <button type="button" className={`${styles.cancel} ${styles.cancelRun}`} disabled={cancelling} onClick={() => void cancel()}>
        Cancelar execução
      </button>
    </>
  );
}
