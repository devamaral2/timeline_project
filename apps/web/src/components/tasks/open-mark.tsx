import type { SVGProps } from "react";

/**
 * O círculo com ponto: o que está em aberto. É o glifo de Em aberto nas tarefas e de Aguardando revisão nas threads, nas
 * linhas, nas abas e nas paradas do gesto. Mesma caixa e traço dos ícones de linha (24, 1.75), para trocar de lugar com eles.
 * É decorativo, como eles: quem o usa dá o nome (o rótulo da aba, da parada ou do glifo de status).
 */
export function OpenMark({ size = 24, strokeWidth = 1.75, ...rest }: Omit<SVGProps<SVGSVGElement>, "strokeWidth"> & { size?: number; strokeWidth?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="2.4" fill="currentColor" stroke="none" />
    </svg>
  );
}
