import { splitFrontmatter } from "@/lib/notes/file-text";
import { MarkdownView, type OpenLink } from "./MarkdownView";
import styles from "./rendered-file.module.css";

/**
 * O texto de um arquivo de skill ou de agente, formatado: o cabeçalho `---` como sumário, com a fonte do resto do texto
 * e quebrando a linha ao chegar na borda (sem rolagem lateral), e o corpo em markdown.
 */
export function RenderedFile({ text, openLink }: { text: string; openLink?: OpenLink }) {
  const { summary, body } = splitFrontmatter(text);
  return (
    <div className={styles.file}>
      {summary.length > 0 ? (
        // biome-ignore lint/a11y/useSemanticElements: o <fieldset> traz borda, margem e legenda do navegador; o grupo só agrupa para o leitor de tela.
        <div className={styles.summary} role="group" aria-label="Sumário do arquivo">
          {summary.map(({ key, value, line }, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: as linhas do cabeçalho são fixas e podem repetir.
            key ? <p key={index}><span>{key}:</span> {value}</p> : <p key={index}>{line}</p>
          ))}
        </div>
      ) : null}
      <MarkdownView source={body} openLink={openLink} />
    </div>
  );
}
