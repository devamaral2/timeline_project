import { RenderedFile } from "@/components/notes/RenderedFile";
import { isMarkdownFile, linkedFile } from "@/lib/person-agents/file-links";
import { readFiles, type ReadingTarget, readingTexts } from "@/lib/person-agents/files";
import { AGENT_TEXTS as TEXTS } from "@/lib/person-agents/texts";
import { cn } from "@/lib/utils";
import type { ReadableFileDto } from "@repo/contracts";
import { ChevronDown, ChevronLeft } from "lucide-react";
import { type RefObject, useEffect, useId, useRef, useState } from "react";
import form from "./agent-form.module.css";
import styles from "./file-reader.module.css";
import installer from "./skill-installer.module.css";

export interface FileReaderProps {
  ref: RefObject<HTMLDivElement | null>;
  target: ReadingTarget;
  onClose: () => void;
}

/**
 * Os arquivos de uma skill ou do agente (ADR 0108), por cima da ficha: um por linha, com o principal já aberto. Só para ler.
 * O markdown abre formatado, com o texto bruto a um toque, e um link para outro arquivo da lista o abre aqui mesmo.
 */
export function FileReader({ ref, target, onClose }: FileReaderProps) {
  const [files, setFiles] = useState<readonly ReadableFileDto[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState<readonly string[]>([]);
  const [raw, setRaw] = useState(false);
  /** O arquivo que um link acabou de abrir: um objeto novo a cada toque, para o mesmo link servir de novo. */
  const [cited, setCited] = useState<{ path: string } | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const ids = useId();
  const { title, hint } = readingTexts(target);

  useEffect(() => {
    backRef.current?.focus({ preventScroll: true });
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` repete a leitura que falhou.
  useEffect(() => {
    let alive = true;
    setFailed(false);
    readFiles(target).then(
      (read) => {
        if (!alive) return;
        setFiles(read);
        setOpen(read.slice(0, 1).map((file) => file.path));
      },
      () => alive && setFailed(true),
    );
    return () => {
      alive = false;
    };
  }, [target, attempt]);

  // O arquivo citado vem para o alto, com o foco nele, depois que o texto dele já ocupa o lugar.
  useEffect(() => {
    if (!cited) return;
    const head = [...(listRef.current?.querySelectorAll<HTMLButtonElement>("button[data-path]") ?? [])].find((button) => button.dataset.path === cited.path);
    head?.focus({ preventScroll: true });
    head?.parentElement?.scrollIntoView?.({ block: "start" });
  }, [cited]);

  const paths = files?.map((file) => file.path) ?? [];
  const openLink = (from: string) => (href: string) => {
    const path = linkedFile(paths, from, href);
    if (path === undefined) return undefined;
    return () => {
      setOpen((current) => (current.includes(path) ? current : [...current, path]));
      setCited({ path });
    };
  };

  const toggle = (path: string) => setOpen((current) => (current.includes(path) ? current.filter((entry) => entry !== path) : [...current, path]));

  return (
    <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={`${ids}-title`} tabIndex={-1} className={installer.panel}>
      <header className={installer.header}>
        <button ref={backRef} type="button" className={installer.back} aria-label={TEXTS.installClose} onClick={onClose}><ChevronLeft aria-hidden /></button>
        <h3 id={`${ids}-title`} className={cn(form.title, styles.title)}>{title}</h3>
        {paths.some(isMarkdownFile) ? (
          <button type="button" className={styles.mode} onClick={() => setRaw(!raw)}>{raw ? TEXTS.renderedFiles : TEXTS.rawFiles}</button>
        ) : null}
      </header>
      <div className={form.body}>
        <p className={form.note}>{hint}</p>
        {failed ? (
          <div role="alert">
            <p className={form.error}>{TEXTS.filesFailed}</p>
            <button type="button" className={installer.action} onClick={() => setAttempt((turn) => turn + 1)}>{TEXTS.retry}</button>
          </div>
        ) : files ? (
          <ul ref={listRef} className={styles.files}>
            {files.map(({ path, content }, index) => (
              <li key={path} className={styles.file}>
                <button type="button" data-path={path} className={styles.head} aria-expanded={open.includes(path)} aria-controls={open.includes(path) ? `${ids}-${index}` : undefined} onClick={() => toggle(path)}>
                  <span className={styles.path}>{path}</span>
                  <ChevronDown className={styles.chevron} aria-hidden />
                </button>
                {!open.includes(path) ? null : isMarkdownFile(path) && !raw ? (
                  <div id={`${ids}-${index}`} className={styles.rendered}><RenderedFile text={content} openLink={openLink(path)} /></div>
                ) : (
                  <pre id={`${ids}-${index}`} className={styles.text}>{content}</pre>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p role="status" className={form.note}>{TEXTS.filesLoading}</p>
        )}
      </div>
    </div>
  );
}
