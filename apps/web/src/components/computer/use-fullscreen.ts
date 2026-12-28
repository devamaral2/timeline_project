"use client";

import { type RefObject, useEffect, useState } from "react";

/** A tela cheia de `target`. `supported` é falso onde o navegador não a oferece (o iPhone), e aí não há o que mostrar. */
export function useFullscreen(target: RefObject<HTMLElement | null>) {
  const [supported, setSupported] = useState(false);
  const [active, setActive] = useState(false);

  useEffect(() => {
    setSupported(document.fullscreenEnabled === true);
    // O Esc e o próprio navegador também saem da tela cheia: por isso o estado vem do documento, não do botão.
    const changed = () => setActive(document.fullscreenElement !== null && document.fullscreenElement === target.current);
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, [target]);

  const toggle = () => {
    const change = document.fullscreenElement ? document.exitFullscreen() : target.current?.requestFullscreen();
    // Recusada pelo navegador, a página segue como está.
    change?.catch(() => undefined);
  };

  return { supported, active, toggle };
}
