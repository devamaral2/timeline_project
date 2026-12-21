/**
 * Os ícones das abas da barra inferior. São desenhos próprios, na grade de
 * 24 e no traço dos outros ícones do app (a barra é quem define a espessura);
 * o app Android repete os mesmos traçados em `core/designsystem/NavIcons.kt`.
 */
const stroke = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.75, strokeLinecap: "round", strokeLinejoin: "round" } as const;

/**
 * Cada desenho marca com `data-nav-part` a peça que faz o gesto quando a aba vira a atual (`shell.module.css`): os blocos
 * do Painel chegam um a um, o check das Tarefas se desenha, o dia da Agenda marca e as camadas dos Artefatos assentam.
 */

/** Painel: quatro blocos de tamanhos alternados, um pouco menores que a grade, para pesar o mesmo que os vizinhos. */
export function PanelNavIcon() {
  return (
    <svg {...stroke} aria-hidden="true">
      <rect data-nav-part="tile" x="3.5" y="3.5" width="7.5" height="9.5" rx="1.5" />
      <rect data-nav-part="tile" x="14" y="3.5" width="6.5" height="5" rx="1.5" />
      <rect data-nav-part="tile" x="14" y="11.5" width="6.5" height="9" rx="1.5" />
      <rect data-nav-part="tile" x="3.5" y="16" width="7.5" height="4.5" rx="1.5" />
    </svg>
  );
}

/** Tarefas: a caixa aberta num canto, com o check saindo por ele. */
export function TasksNavIcon() {
  return (
    <svg {...stroke} aria-hidden="true">
      <path d="M20.5 12v6.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2H15" />
      <path data-nav-part="check" d="M8 11l3.5 3.5L21.5 4" />
    </svg>
  );
}

/** Agenda: o calendário com um só dia marcado, à esquerda. */
export function AgendaNavIcon() {
  return (
    <svg {...stroke} data-nav-icon="agenda" aria-hidden="true">
      <path d="M8 2v4M16 2v4M3 10h18" />
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <rect data-nav-part="day" x="6.25" y="13.25" width="4.75" height="4.75" rx="1.3" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** Artefatos: três camadas empilhadas, a de cima inteira e as outras duas só com a borda de baixo. */
export function ArtifactsNavIcon() {
  return (
    <svg {...stroke} aria-hidden="true">
      <path data-nav-part="top" d="M12 3l9 4.5-9 4.5-9-4.5z" />
      <path d="M3 12l9 4.5 9-4.5" />
      <path data-nav-part="low" d="M3 16.5l9 4.5 9-4.5" />
    </svg>
  );
}

/** Execuções: o robô de uma cabeça só, com a antena e os dois olhos. */
export function RunsNavIcon() {
  return (
    <svg {...stroke} aria-hidden="true">
      <path d="M12 3v3" />
      <rect x="4" y="6" width="16" height="13" rx="3.5" />
      <path d="M9 12v1.5M15 12v1.5" />
      <path d="M9.5 16.5h5" />
    </svg>
  );
}
