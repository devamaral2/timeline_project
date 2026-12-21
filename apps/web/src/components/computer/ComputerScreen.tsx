"use client";

import { useRef } from "react";
import { BackLink, DetailFrame, DetailHeading, DetailMessage, DetailNav } from "@/components/detail/detail-parts";
import { useReadOnly } from "@/lib/session/read-only-store";
import { waitingText } from "./ComputerNotice";
import styles from "./computer.module.css";
import { useComputerPower } from "./use-computer-power";
import { type ScreenView, useComputerScreen } from "./use-computer-screen";

const UNAVAILABLE: Record<Extract<ScreenView, { kind: "unavailable" }>["reason"], string> = {
  unreachable: "Não há computador disponível agora. O seu não respondeu: ele pode estar desligado. A página tenta de novo sozinha.",
  local_mode: "Não há computador disponível: no modo local o computador não tem tela, o agente trabalha na máquina de quem roda o app.",
  not_configured: "Não há computador disponível: esta instalação não tem computador para o agente.",
};

function message(view: ScreenView): string {
  switch (view.kind) {
    case "connecting":
      return "Conectando ao seu computador…";
    case "connected":
      return "Ao vivo. É só para ver: o mouse e o teclado daqui não chegam ao computador.";
    case "lost":
      return "A conexão com o computador caiu. Tentando de novo…";
    case "offline":
      return "Você está sem internet. A tela volta quando a conexão voltar.";
    case "starting":
      return "Seu computador está ligando. A tela aparece em instantes.";
    case "unavailable":
      return UNAVAILABLE[view.reason];
  }
}

/** "Computador" (Configurações > Computador): a tela do computador da própria pessoa, ao vivo (ADR 0065). */
export function ComputerScreen({ userId }: { userId: string }) {
  const readOnly = useReadOnly();
  const target = useRef<HTMLDivElement>(null);
  // Abrir a página acorda o computador (ADR 0064); a tela só é pedida quando ele está ligado, e entra sozinha.
  const { power, retry } = useComputerPower(!readOnly, { keepAwake: true });
  const view = useComputerScreen(target, !readOnly && power.kind === "ready");
  const off = power.kind === "waking" || power.kind === "waiting" || power.kind === "failed";

  return (
    <DetailFrame
      leadLabel="Resumo do computador"
      bodyLabel="Tela do computador"
      lead={
        <>
          <DetailNav label="Navegação do computador" back={<BackLink href={`/${userId}`} label="Voltar" />} title="Configurações" />
          <DetailHeading eyebrow="Agente" sans>Computador</DetailHeading>
          <p className={styles.intro}>O computador onde o agente navega e trabalha quando você pede. Aqui você acompanha a tela dele.</p>
        </>
      }
    >
      {readOnly ? (
        <DetailMessage>A tela do computador só aparece para quem entrou na própria conta.</DetailMessage>
      ) : (
        <>
          {off ? (
            <p className={styles.status} role="status" data-state={power.kind}>
              {power.kind === "waking" ? message({ kind: "starting" }) : power.kind === "waiting" ? `${waitingText(power.awake, power.max)} O seu liga assim que um deles dormir.` : "Seu computador não ligou."}
            </p>
          ) : (
            <p className={styles.status} role="status" data-state={view.kind}>{message(view)}</p>
          )}
          {power.kind === "failed" ? <button type="button" className={styles.retry} onClick={retry}>Tentar de novo</button> : null}
          {/* O noVNC desenha aqui dentro; fora da ligação a moldura some. */}
          <div ref={target} className={styles.screen} data-testid="tela-do-computador" hidden={off || (view.kind !== "connected" && view.kind !== "connecting")} />
        </>
      )}
    </DetailFrame>
  );
}
