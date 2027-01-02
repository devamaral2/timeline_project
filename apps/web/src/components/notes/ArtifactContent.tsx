import type { ArtifactDto } from "@repo/contracts";
import { hasTextBody } from "@repo/contracts/artifact-types";
import { ArtifactViewScreen } from "@/components/artifact-view/ArtifactViewBlocks";
import { DetailFact, DetailFacts } from "@/components/detail/detail-parts";
import { noteMarkdownOf } from "@/lib/notes/notes-model";
import { summaryCardsFor } from "@/lib/notes/summary-cards";
import { AgentFileNoteView } from "./AgentFileNoteView";
import { MarkdownView } from "./MarkdownView";
import { SummaryCards } from "./SummaryCards";
import styles from "./notes.module.css";

const workoutCategoryLabels = { cardio: "Cardio", strength: "Força", free: "Livre" } as const;

/**
 * O conteúdo do artefato aberto. Texto e roteador: o markdown, sem o título repetido na primeira linha; na página e na
 * transcrição guardadas pela extensão, com os metadados (`artifact.view`) acima dele. Registro
 * (alimento, treino, sono, treino do relógio e os tipos da pessoa): a tela que o servidor montou (`artifact.view`, ADR
 * 0074). Skill e agente: o arquivo para o qual apontam. Exercício do catálogo: a categoria e a situação.
 *
 * Notícias, resumo de e-mail e transcrição saem em fichas quando o texto tem títulos
 * (`docs/summary-cards.md`); a nota que é a transcrição de um vídeo da Leitura diária também. Com
 * `embedded` (dentro da tarefa) as fichas são as mesmas, sem ação preenchida.
 */
export function ArtifactContent({ artifact, embedded = false }: { artifact: ArtifactDto; embedded?: boolean }) {
  if (hasTextBody(artifact)) {
    const body = noteMarkdownOf(artifact);
    if (body === "") return null;
    const summary = summaryCardsFor(artifact.type, body);
    const text = summary
      ? <SummaryCards document={summary} fill={!embedded} />
      : <article className={styles.noteText} aria-label="Conteúdo da nota"><MarkdownView source={body} /></article>;
    if (!artifact.view) return text;
    return (
      <>
        <section className={styles.savedMetadata} aria-label="Sobre o conteúdo"><ArtifactViewScreen view={artifact.view} /></section>
        {text}
      </>
    );
  }
  if (artifact.view) return <article aria-label="Conteúdo da nota"><ArtifactViewScreen view={artifact.view} /></article>;
  switch (artifact.type) {
    case "skill":
    case "agent":
      return <AgentFileNoteView data={artifact.data} />;
    case "workout":
      return (
        <DetailFacts label="Exercício do catálogo">
          <DetailFact label="Categoria">{workoutCategoryLabels[artifact.data.category]}</DetailFact>
          <DetailFact label="Situação">{artifact.data.active ? "Ativo" : "Inativo"}</DetailFact>
        </DetailFacts>
      );
    default:
      return null;
  }
}
