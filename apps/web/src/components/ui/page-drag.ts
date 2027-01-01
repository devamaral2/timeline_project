/**
 * As regras do arrasto que troca de pagina: a de status de Tarefas e Execucoes (`StatusPager`) e a de dia da Agenda. Quem fica
 * com um toque que comeca abaixo do topo da area que pagina: a borda da tela (mesmo em cima de uma linha) e qualquer ponto que nao
 * seja uma linha nem um controle sao da troca de pagina; o meio de uma linha e dela, e os botoes, as folhas e a barra de baixo
 * ficam com o proprio toque.
 */

/** Ate quantos pixels da borda da tela um arrasto ainda e da troca de pagina, mesmo comecando em cima de uma linha. */
export const PAGE_EDGE_PX = 24;
/** Quantos pixels o dedo anda antes de o eixo se decidir: na vertical a lista rola, na horizontal a pagina anda. */
export const PAGE_LOCK_PX = 8;
/** A velocidade (px/ms) a partir da qual um arremesso vale a pagina vizinha, ainda que o dedo nao tenha andado o bastante. */
export const PAGE_FLING_PX_MS = 0.3;

/** O toque como a troca de pagina o le: o do React (dentro da area) e o do documento (fora dela) tem os dois isto. */
export type PagePress = Pick<PointerEvent, "clientX" | "clientY" | "target" | "pointerType" | "button" | "pointerId" | "stopPropagation" | "preventDefault">;

/** O que fica fora da area e e dono do proprio toque: a barra de baixo, o cabecalho, folhas e dialogos, os controles. */
const OUTSIDE_CONTROLS = "a, button, input, textarea, select, label, nav, header, dialog, [role=dialog], [role=button], [contenteditable]";
/** No meio, a linha (e o que ela tem dentro) e os botoes ficam com o toque. */
const ROW_OR_CONTROL = "li, a, button, input, textarea, select, label, [role=button], [contenteditable]";

/**
 * De quem e o toque que comeca em `press`, para a area `root` que pagina e cujo topo esta em `top` (px da janela): `"edge"` (a
 * borda da tela), `"free"` (fora das linhas e dos controles) ou `null` (acima do topo, num controle, numa linha, ou com uma folha
 * aberta por cima). A folha em que a propria area esta nao conta: ela nao esta por cima.
 */
export function pageDragZone(press: Pick<PagePress, "clientX" | "clientY" | "target">, root: Element, top: number): "edge" | "free" | null {
  const target = press.target instanceof Element ? press.target : null;
  if (!target || press.clientY < top) return null;
  // Uma folha, um dialogo ou a barra de baixo por cima: o toque e deles.
  if (target.closest(OUTSIDE_CONTROLS) && !root.contains(target)) return null;
  if ([...document.querySelectorAll('[aria-modal="true"], dialog[open]')].some((sheet) => !sheet.contains(root))) return null;
  if (press.clientX < PAGE_EDGE_PX || press.clientX > window.innerWidth - PAGE_EDGE_PX) return "edge";
  if (target.closest(ROW_OR_CONTROL)) return null;
  return "free";
}
