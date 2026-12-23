"use client";

import "./devtools-off";
import { Renderer } from "@openuidev/react-lang";
import { useState } from "react";
import styles from "./generative-ui.module.css";
import { CanSendContext, library } from "./library";

/**
 * Uma tela que o agente escreveu em OpenUI Lang (ADR 0073), desenhada com os componentes do app. Sem `onSend` ela fica so
 * para ver. Sem um programa que se leia, um aviso no lugar: o codigo nunca aparece para a pessoa.
 */
export default function GeneratedUi({ program, streaming, onSend }: { program: string; streaming: boolean; onSend?: (text: string) => void }) {
  const [readable, setReadable] = useState(true);
  return (
    <CanSendContext.Provider value={Boolean(onSend)}>
      <Renderer
        response={program}
        library={library}
        isStreaming={streaming}
        onParseResult={(result) => setReadable(Boolean(result?.root))}
        onAction={(action) => {
          if (action.type === "continue_conversation") onSend?.(action.humanFriendlyMessage);
        }}
      />
      {readable || streaming ? null : <p className={styles.failed}>Não foi possível desenhar esta parte da resposta.</p>}
    </CanSendContext.Provider>
  );
}
