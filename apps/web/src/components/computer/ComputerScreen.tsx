"use client";

import { Maximize2, Minimize2 } from "lucide-react";
import { useRef } from "react";
import { BackLink, DetailFrame, DetailHeading, DetailMessage, DetailNav, detailIcon } from "@/components/detail/detail-parts";
import { COMPUTER_TEXTS, controlText, waitingText } from "@/lib/computer/texts";
import { useReadOnly } from "@/lib/session/read-only-store";
import styles from "./computer.module.css";
import { ScreenControls } from "./ScreenControls";
import { useComputerPower } from "./use-computer-power";
import { type ScreenView, useComputerScreen } from "./use-computer-screen";
import { useFullscreen } from "./use-fullscreen";

const UNAVAILABLE: Record<Extract<ScreenView, { kind: "unavailable" }>["reason"], string> = {
  unreachable: COMPUTER_TEXTS.unavailableUnreachable,
  local_mode: COMPUTER_TEXTS.unavailableLocalMode,
  not_configured: COMPUTER_TEXTS.unavailableNotConfigured,
};

function message(view: ScreenView): string {
  return view.kind === "unavailable" ? UNAVAILABLE[view.reason] : COMPUTER_TEXTS[view.kind];
}

/** "Computador" (Configurações > Computador): a tela do computador da própria pessoa, ao vivo (ADR 0065). */
export function ComputerScreen({ userId }: { userId: string }) {
  const readOnly = useReadOnly();
  const target = useRef<HTMLDivElement>(null);
  // Vai inteiro à tela cheia: o aviso e o botão de devolver seguem à vista.
  const stage = useRef<HTMLDivElement>(null);
  const fullscreen = useFullscreen(stage);
  // Abrir a página acorda o computador (ADR 0064); a tela só é pedida quando ele está ligado, e entra sozinha.
  const { power, retry } = useComputerPower(!readOnly, { keepAwake: true });
  const { view, control, take, release } = useComputerScreen(target, !readOnly && power.kind === "ready");
  const off = power.kind === "waking" || power.kind === "waiting" || power.kind === "failed";
  const live = !off && view.kind === "connected";

  return (
    <DetailFrame
      leadLabel="Resumo do computador"
      bodyLabel="Tela do computador"
      lead={
        <>
          <DetailNav label="Navegação do computador" back={<BackLink href={`/${userId}`} label="Voltar" />} title="Configurações" />
          <DetailHeading eyebrow={COMPUTER_TEXTS.eyebrow} sans>{COMPUTER_TEXTS.title}</DetailHeading>
          <p className={styles.intro}>{COMPUTER_TEXTS.intro}</p>
        </>
      }
    >
      {readOnly ? (
        <DetailMessage>A tela do computador só aparece para quem entrou na própria conta.</DetailMessage>
      ) : (
        <div ref={stage} className={styles.stage} data-testid="palco-do-computador">
          {off ? (
            <p className={styles.status} role="status" data-state={power.kind}>
              {power.kind === "waking" ? COMPUTER_TEXTS.starting : power.kind === "waiting" ? `${waitingText(power.awake, power.max)} ${COMPUTER_TEXTS.waitingForSlot}` : COMPUTER_TEXTS.startFailed}
            </p>
          ) : (
            <p className={styles.status} role="status" data-state={view.kind}>{view.kind === "connected" ? controlText(control) : message(view)}</p>
          )}
          {live || fullscreen.active ? (
            <div className={styles.controls}>
              {live ? <ScreenControls control={control} onTake={take} onRelease={release} /> : null}
              {/* A ligação pode cair em tela cheia: o botão de sair dela fica. */}
              {fullscreen.supported ? (
                <button type="button" className={styles.control} onClick={fullscreen.toggle}>
                  {fullscreen.active ? <Minimize2 {...detailIcon} /> : <Maximize2 {...detailIcon} />}
                  {fullscreen.active ? "Sair da tela cheia" : "Tela cheia"}
                </button>
              ) : null}
            </div>
          ) : null}
          {power.kind === "failed" ? <button type="button" className={styles.retry} onClick={retry}>{COMPUTER_TEXTS.retry}</button> : null}
          {/* O noVNC desenha aqui dentro; fora da ligação a moldura some. */}
          <div ref={target} className={styles.screen} data-testid="tela-do-computador" data-control={control.state} hidden={off || (view.kind !== "connected" && view.kind !== "connecting")} />
        </div>
      )}
    </DetailFrame>
  );
}
