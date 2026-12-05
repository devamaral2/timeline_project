"use client";

import { type RefObject, useCallback, useLayoutEffect, useRef, useState } from "react";

/** Quanto o corpo pode estar acima do fim e ainda contar como "no fim" (uma linha do log tem 18 px). */
const END_SLACK_PX = 16;

export interface LogFollow {
  bodyRef: RefObject<HTMLDivElement | null>;
  follow: boolean;
  /** Para o `onScroll` do corpo: rolar para longe do fim desliga o seguir; o salto do próprio painel (que cai no fim) não. */
  onScroll: () => void;
  toggle: () => void;
  jumpToEnd: () => void;
}

/**
 * O seguimento do fim do log. Nasce ligado e, ligado, leva o corpo ao fim a cada mudança de `content`. Rolar para
 * cima desliga; "Ir para o final" volta ao fim e religa; ligar a chave leva ao fim, e desligá-la solta a vista.
 */
export function useLogFollow(content: unknown): LogFollow {
  const bodyRef = useRef<HTMLDivElement>(null);
  const [follow, setFollow] = useState(true);

  const scrollToEnd = useCallback(() => {
    const body = bodyRef.current;
    if (body) body.scrollTop = body.scrollHeight;
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `content` só diz que o texto mudou
  useLayoutEffect(() => {
    if (follow) scrollToEnd();
  }, [follow, content, scrollToEnd]);

  const onScroll = useCallback(() => {
    const body = bodyRef.current;
    if (body && body.scrollHeight - body.scrollTop - body.clientHeight > END_SLACK_PX) setFollow(false);
  }, []);
  const jumpToEnd = useCallback(() => {
    scrollToEnd();
    setFollow(true);
  }, [scrollToEnd]);
  const toggle = useCallback(() => setFollow((current) => !current), []);

  return { bodyRef, follow, onScroll, toggle, jumpToEnd };
}
