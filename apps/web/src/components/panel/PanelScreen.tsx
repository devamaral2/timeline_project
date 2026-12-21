import { PanelNavIcon } from "@/components/ui/nav-icons";
import page from "@/components/ui/page.module.css";

/**
 * O Painel, a primeira aba da barra inferior. A tela é provisória: a aba já existe para a barra de cinco abas, e o
 * conteúdo ainda não foi definido. Por isso leva só o molde das outras abas (`page.module.css`): o nome no alto e o
 * estado vazio.
 */
export function PanelScreen() {
  return (
    <main id="conteudo" className={page.frame}>
      <section className={page.lead} aria-label="Resumo do painel">
        <h1 className={page.eyebrow}>Painel</h1>
      </section>
      <section className={page.body} aria-label="Conteúdo do painel">
        <div className={page.empty}>
          <PanelNavIcon />
          <h2 className={page.emptyTitle}>Painel em construção</h2>
          <p className={page.emptyText}>Esta seção ainda não tem conteúdo. A Agenda, as Tarefas e os Artefatos continuam nas abas ao lado.</p>
        </div>
      </section>
    </main>
  );
}
