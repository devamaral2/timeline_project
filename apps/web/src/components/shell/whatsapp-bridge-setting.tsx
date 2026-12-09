"use client";

import type { WhatsAppBridgeDto } from "@repo/contracts";
import { TIMELINE_TIME_ZONE } from "@repo/timeline";
import { QrCode } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { ApiRequestError } from "@/lib/api/client-request";
import { getWhatsAppBridge, restartWhatsAppPairing } from "@/lib/api/whatsapp";
import styles from "./shell.module.css";

const FAILURE = "Não foi possível falar com o servidor. Tente novamente.";
/** O QR do WhatsApp muda a cada ~20 s: enquanto a ponte o pede, a tela relê em poucos segundos. */
const QR_POLL_MS = 4000;
const POLL_MS = 15000;

const sinceFormat = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: TIMELINE_TIME_ZONE });

function statusText(bridge: WhatsAppBridgeDto): string {
  const since = bridge.since ? sinceFormat.format(new Date(bridge.since)) : "";
  switch (bridge.status) {
    case "connected":
      return `Conectada desde ${since}. As conversas de texto ficam guardadas por poucos dias para o agente de WhatsApp ler; a ponte nunca envia mensagem.`;
    case "awaiting_qr":
      return "Esperando o pareamento. No WhatsApp do celular, abra Aparelhos conectados, toque em Conectar um aparelho e leia o código.";
    default:
      if (bridge.reason === "logged_out") return `O celular desligou este aparelho (desde ${since}). Pareie de novo para a ponte voltar a guardar as conversas.`;
      if (bridge.reason === "other_instance") return "Outro processo da API mantém a conexão deste ambiente.";
      return `Sem conexão desde ${since}, tentando de novo sozinha.`;
  }
}

/**
 * "Ponte do WhatsApp" nas Configurações (ADR 0038): o estado da ponte (conectada, desconectada ou pedindo o QR) e o QR
 * code para parear. Só o dono das integrações a vê: para os outros a API responde 403, e com a ponte desligada neste
 * ambiente não há o que mostrar; nos dois casos a seção some.
 */
export function WhatsAppBridgeSetting() {
  const [bridge, setBridge] = useState<WhatsAppBridgeDto | undefined>(undefined);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** O dono lê o estado uma vez e relê enquanto ele pode mudar; quem não é o dono nunca relê. */
  const [hidden, setHidden] = useState(false);

  const read = useCallback(async () => {
    try {
      const next = await getWhatsAppBridge();
      if (!next.enabled) return setHidden(true);
      setBridge(next);
      setError(null);
    } catch (failure) {
      if (failure instanceof ApiRequestError && failure.kind === "forbidden") return setHidden(true);
      setError(FAILURE);
    }
  }, []);

  useEffect(() => {
    if (hidden) return;
    void read();
    const timer = setInterval(() => void read(), bridge?.status === "awaiting_qr" ? QR_POLL_MS : POLL_MS);
    return () => clearInterval(timer);
  }, [hidden, read, bridge?.status]);

  async function restart() {
    setBusy(true);
    setError(null);
    try {
      setBridge(await restartWhatsAppPairing());
      setConfirming(false);
      // O QR chega na leitura seguinte, quando a nova conexão o pede.
      await read();
    } catch {
      setError(FAILURE);
    } finally {
      setBusy(false);
    }
  }

  if (hidden || !bridge) return null;

  return (
    <section className={styles.whatsappBridge} aria-label="Ponte do WhatsApp">
      <h3>Ponte do WhatsApp</h3>
      <p>{statusText(bridge)}</p>
      {bridge.status === "awaiting_qr" && bridge.qrSvg ? (
        // O desenho vem do servidor como SVG; num <img> ele não executa nada.
        // biome-ignore lint/performance/noImgElement: um data URL, sem otimização possível.
        <img alt="QR code para parear o WhatsApp" src={`data:image/svg+xml;utf8,${encodeURIComponent(bridge.qrSvg)}`} />
      ) : null}
      {bridge.status !== "awaiting_qr" ? (
        confirming ? (
          <>
            <p>A sessão atual será apagada. O aparelho antigo continua em Aparelhos conectados do celular até você removê-lo.</p>
            <button type="button" disabled={busy} onClick={() => void restart()}>
              <QrCode aria-hidden />
              Confirmar: apagar a sessão e parear
            </button>
            <button type="button" disabled={busy} onClick={() => setConfirming(false)}>Cancelar</button>
          </>
        ) : (
          <button type="button" disabled={busy} onClick={() => setConfirming(true)}>
            <QrCode aria-hidden />
            Parear de novo
          </button>
        )
      ) : null}
      {error ? <p role="alert">{error}</p> : null}
    </section>
  );
}
