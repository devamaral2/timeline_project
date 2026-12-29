import { useEffect, useRef } from "react";
import { flushSync } from "react-dom";

/**
 * Sair da página apaga da tela o segredo que está nela, com `forget`. Vale também quando o navegador guarda a página para o botão de
 * voltar: por isso a mudança é aplicada na hora, antes de a tela ser guardada.
 */
export function useForgetOnLeave(forget: () => void) {
  const latest = useRef(forget);
  useEffect(() => {
    latest.current = forget;
  });
  useEffect(() => {
    const leave = () => flushSync(() => latest.current());
    window.addEventListener("pagehide", leave);
    return () => window.removeEventListener("pagehide", leave);
  }, []);
}
