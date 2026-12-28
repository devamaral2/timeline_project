import { readFiles, type ReadingTarget, readingTexts } from "@/lib/person-agents/files";
import { AGENT_TEXTS as TEXTS } from "@/lib/person-agents/texts";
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

/** Os arquivos de uma skill ou do agente (ADR 0098), por cima da ficha: um por linha, com o principal já aberto. Só para ler. */
export function FileReader({ ref, target, onClose }: FileReaderProps) {
  const [files, setFiles] = useState<readonly ReadableFileDto[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState<readonly string[]>([]);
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

  const toggle = (path: string) => setOpen((current) => (current.includes(path) ? current.filter((entry) => entry !== path) : [...current, path]));

  return (
    <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={`${ids}-title`} tabIndex={-1} className={installer.panel}>
      <header className={installer.header}>
        <button ref={backRef} type="button" className={installer.back} aria-label={TEXTS.installClose} onClick={onClose}><ChevronLeft aria-hidden /></button>
        <h3 id={`${ids}-title`} className={form.title}>{title}</h3>
      </header>
      <div className={form.body}>
        <p className={form.note}>{hint}</p>
        {failed ? (
          <div role="alert">
            <p className={form.error}>{TEXTS.filesFailed}</p>
            <button type="button" className={installer.action} onClick={() => setAttempt((turn) => turn + 1)}>{TEXTS.retry}</button>
          </div>
        ) : files ? (
          <ul className={styles.files}>
            {files.map(({ path, content }, index) => (
              <li key={path} className={styles.file}>
                <button type="button" className={styles.head} aria-expanded={open.includes(path)} aria-controls={open.includes(path) ? `${ids}-${index}` : undefined} onClick={() => toggle(path)}>
                  <span className={styles.path}>{path}</span>
                  <ChevronDown className={styles.chevron} aria-hidden />
                </button>
                {open.includes(path) ? <pre id={`${ids}-${index}`} className={styles.text}>{content}</pre> : null}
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
