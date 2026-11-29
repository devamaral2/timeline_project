"use client";

import { Check, Copy, Link2, Link2Off } from "lucide-react";
import { useEffect, useState } from "react";
import { createShareLink, readShareLink, revokeShareLink, shareLinkUrl } from "@/lib/session/share-link-client";
import styles from "./shell.module.css";

const FAILURE = "Não foi possível falar com o servidor. Tente novamente.";

const createdOn = (iso: string) => new Date(iso).toLocaleDateString("pt-BR");

/**
 * "Link da agenda" nas Configurações: quem recebe o link vê a agenda e os artefatos sem conta, sem poder mudar
 * nada. O endereço só aparece quando é gerado (o servidor guarda só o hash); gerar outro invalida o anterior.
 */
export function ShareLinkSetting() {
  /** `undefined`: ainda lendo; `null`: sem link ativo; senão, quando o ativo foi gerado. */
  const [createdAt, setCreatedAt] = useState<string | null | undefined>(undefined);
  const [url, setUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    readShareLink().then(
      (status) => { if (!cancelled) setCreatedAt(status.link?.createdAt ?? null); },
      () => { if (!cancelled) setError(FAILURE); },
    );
    return () => { cancelled = true; };
  }, []);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch {
      setError(FAILURE);
    } finally {
      setBusy(false);
    }
  }

  const generate = () => run(async () => {
    const created = await createShareLink();
    setCreatedAt(created.createdAt);
    setUrl(shareLinkUrl(created.token));
    setCopied(false);
  });

  const revoke = () => run(async () => {
    await revokeShareLink();
    setCreatedAt(null);
    setUrl(null);
  });

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      setError("Não foi possível copiar. Selecione o link e copie à mão.");
    }
  }

  return (
    <section className={styles.shareLink} aria-label="Link da agenda">
      <h3>Link da agenda</h3>
      <p>Quem tiver o link vê sua agenda e seus artefatos sem entrar na conta. Não dá para criar, editar nem excluir. O chat fica de fora.</p>
      {url ? (
        <>
          <input readOnly aria-label="Endereço do link da agenda" value={url} onFocus={(event) => event.currentTarget.select()} />
          <button type="button" onClick={() => void copy(url)}>
            {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
            {copied ? "Link copiado" : "Copiar link"}
          </button>
          <p>Copie agora: o endereço não aparece de novo.</p>
        </>
      ) : createdAt ? (
        <p>Há um link ativo, gerado em {createdOn(createdAt)}.</p>
      ) : null}
      {createdAt === undefined ? null : (
        <button type="button" disabled={busy} onClick={() => void generate()}>
          <Link2 aria-hidden />
          {createdAt ? "Gerar novo link (o anterior para de valer)" : "Gerar link"}
        </button>
      )}
      {createdAt ? (
        <button type="button" disabled={busy} onClick={() => void revoke()}>
          <Link2Off aria-hidden />
          Desativar link
        </button>
      ) : null}
      {error ? <p role="alert">{error}</p> : null}
    </section>
  );
}
