/**
 * Em desenvolvimento, `@openuidev/react-lang` baixa de uma CDN um painel de inspecao e o roda dentro da pagina logada.
 * Esta marca e a que ele confere para nao montar duas vezes: posta antes do import dele, o painel nunca carrega.
 * O import deste arquivo vem sempre antes do de `@openuidev/react-lang`.
 */
(globalThis as { [key: symbol]: unknown })[Symbol.for("openui.devtools.autoMount")] = true;

export {};
