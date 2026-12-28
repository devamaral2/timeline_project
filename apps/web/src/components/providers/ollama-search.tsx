"use client";

import { MIN_OLLAMA_QUERY, MAX_OLLAMA_QUERY, type OllamaModelDto, type OllamaTagsDto } from "@repo/contracts";
import { ChevronDown, Search, X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { ApiRequestError } from "@/lib/api/client-request";
import { listOllamaTags, searchOllamaModels } from "@/lib/api/ollama-models";
import { COMPUTER_MODEL_TEXTS as TEXTS } from "@/lib/machines/model-texts";
import type { ComputerGroup } from "@/lib/machines/models";
import { FIRST_VERSIONS, ollamaDetail, ollamaVersions } from "@/lib/machines/ollama";
import type { WantedModel } from "@/lib/machines/use-computers";
import styles from "./providers-screen.module.css";

/** O que a pessoa para de digitar antes de a busca sair. */
const TYPING_MS = 400;

type Read<T> = { status: "loading" } | { status: "failed"; text: string } | { status: "ready"; value: T };

const failed = (error: unknown): { status: "failed"; text: string } => ({
  status: "failed",
  text: error instanceof ApiRequestError && error.code === "ollama_model_not_found" ? TEXTS.ollamaErrors.ollama_model_not_found : TEXTS.ollamaFailed,
});

const wordsOf = (query: string) => query.trim().replace(/\s+/g, " ");
/** O texto já basta para uma busca: os resultados tomam o lugar da lista. */
export const searchesOllama = (query: string): boolean => wordsOf(query).length >= MIN_OLLAMA_QUERY;

/** Lê de novo quando `key` muda; a resposta de uma leitura velha não entra. */
function useRead<T>(key: string | null, read: (key: string) => Promise<T>, delayMs: number): Read<T> | null {
  const [state, setState] = useState<{ key: string; answer: Read<T> } | null>(null);
  useEffect(() => {
    if (key === null) return;
    let current = true;
    const timer = window.setTimeout(() => {
      read(key).then(
        (value) => { if (current) setState({ key, answer: { status: "ready", value } }); },
        (error) => { if (current) setState({ key, answer: failed(error) }); },
      );
    }, delayMs);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [key, read, delayMs]);
  if (key === null) return null;
  return state?.key === key ? state.answer : { status: "loading" };
}

export interface OllamaSearchProps {
  query: string;
  onQuery: (query: string) => void;
  /** Onde dá para baixar; vazio sem computador nenhum. */
  targets: readonly ComputerGroup[];
  sending: ReadonlySet<string>;
  errors: Readonly<Record<string, string>>;
  /** `machineId` é `null` quando ainda não há computador: quem recebe oferece a instalação. */
  onDownload: (machineId: string | null, model: WantedModel) => void;
}

/** Procurar por palavra outros modelos na biblioteca do Ollama (ADR 0098): as famílias que casam e, na aberta, as versões. */
export function OllamaSearch({ query, onQuery, targets, sending, errors, onDownload }: OllamaSearchProps) {
  const id = useId();
  const [open, setOpen] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const found = useRead(searchesOllama(query) ? wordsOf(query) : null, searchOllamaModels, TYPING_MS);
  const target = targets.find((group) => group.machineId === chosen) ?? targets[0];

  return (
    <div className={styles.ollama}>
      <label className={styles.label} htmlFor={`${id}-search`}>{TEXTS.ollamaSearch}</label>
      <div className={styles.search}>
        <Search aria-hidden />
        <input
          id={`${id}-search`}
          type="search"
          className={styles.searchInput}
          placeholder={TEXTS.ollamaPlaceholder}
          autoComplete="off"
          enterKeyHint="search"
          maxLength={MAX_OLLAMA_QUERY}
          value={query}
          onChange={(event) => { onQuery(event.target.value); setOpen(null); }}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || !query) return;
            event.preventDefault();
            onQuery("");
          }}
        />
        {query ? <button type="button" className={styles.clear} aria-label={TEXTS.ollamaClear} onClick={() => onQuery("")}><X aria-hidden /></button> : null}
      </div>
      {found && targets.length > 1 ? (
        <label className={styles.ollamaTarget}>
          {TEXTS.ollamaTarget}
          <select className={styles.select} value={target?.machineId} onChange={(event) => setChosen(event.target.value)}>
            {targets.map((group) => <option key={group.machineId} value={group.machineId}>{group.machineName}</option>)}
          </select>
        </label>
      ) : null}
      {found?.status === "loading" ? <p className={styles.help} role="status">{TEXTS.ollamaSearching}</p> : null}
      {found?.status === "failed" ? <p className={styles.error} role="alert">{found.text}</p> : null}
      {found?.status === "ready" && found.value.models.length === 0 ? <p className={styles.help} role="status">{TEXTS.ollamaNone}</p> : null}
      {found?.status === "ready" && found.value.models.length > 0 ? (
        <ul className={styles.models} aria-label={TEXTS.ollamaResults}>
          {found.value.models.map((model) => (
            <Family
              key={model.name}
              model={model}
              open={open === model.name}
              target={target}
              sending={sending}
              errors={errors}
              onToggle={() => setOpen((current) => (current === model.name ? null : model.name))}
              onDownload={onDownload}
            />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function Family({ model, open, onToggle, ...versions }: {
  model: OllamaModelDto;
  open: boolean;
  target: ComputerGroup | undefined;
  onToggle: () => void;
} & Pick<OllamaSearchProps, "sending" | "errors" | "onDownload">) {
  const id = useId();
  const detail = ollamaDetail(model);
  return (
    <li className={styles.family}>
      <button type="button" className={styles.familyHead} aria-expanded={open} aria-controls={open ? id : undefined} onClick={onToggle}>
        <span className={styles.modelTexts}>
          <span className={styles.name}>{model.name}</span>
          {/* A descrição é do Ollama, em inglês. */}
          {model.description ? <span className={styles.modelDescription} lang="en">{model.description}</span> : null}
          {detail ? <span className={styles.modelStatus}>{detail}</span> : null}
        </span>
        <ChevronDown className={styles.chevron} aria-hidden />
      </button>
      {open ? <div id={id}><Versions name={model.name} {...versions} /></div> : null}
    </li>
  );
}

function Versions({ name, target, sending, errors, onDownload }: { name: string; target: ComputerGroup | undefined } & Pick<OllamaSearchProps, "sending" | "errors" | "onDownload">) {
  const read = useRead<OllamaTagsDto>(name, listOllamaTags, 0);
  const [all, setAll] = useState(false);
  if (read?.status === "failed") return <p className={styles.error} role="alert">{read.text}</p>;
  if (read?.status !== "ready") return <p className={styles.help} role="status">{TEXTS.ollamaLoadingVersions}</p>;
  const versions = ollamaVersions(read.value, target);
  if (versions.length === 0) return <p className={styles.help}>{TEXTS.ollamaNoVersions}</p>;
  const shown = all ? versions : versions.slice(0, FIRST_VERSIONS);
  const machineId = target?.machineId ?? null;
  return (
    <>
      <ul className={styles.versions} aria-label={TEXTS.ollamaVersionsOf(name)}>
        {shown.map((version) => {
          const key = `${machineId ?? ""}|${version.id}`;
          const waiting = sending.has(key);
          return (
            <li key={version.id} className={styles.version}>
              <span className={styles.modelTexts}>
                <span className={styles.versionTag}>{version.tag}</span>
                <span className={styles.modelStatus}>{version.needs}</span>
                {version.known ? <span className={styles.modelNote} role="status">{version.known}</span> : null}
                {errors[key] ? <span className={styles.error} role="alert">{errors[key]}</span> : null}
              </span>
              {version.known ? null : (
                <button
                  type="button"
                  className={styles.outline}
                  aria-label={version.label}
                  aria-disabled={waiting || undefined}
                  onClick={() => { if (!waiting) onDownload(machineId, { id: version.id, name: version.name }); }}
                >
                  {TEXTS.download}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {shown.length < versions.length ? <button type="button" className={styles.ghost} onClick={() => setAll(true)}>{TEXTS.ollamaMore(versions.length - shown.length)}</button> : null}
    </>
  );
}
