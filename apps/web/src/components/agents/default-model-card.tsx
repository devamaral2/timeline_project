"use client";

import type { FreeUsageDto, ModelSelection } from "@repo/contracts";
import { isCustomProviderId } from "@repo/contracts/custom-providers";
import type { DefaultModelDto, ProviderDto } from "@repo/contracts/providers";
import { TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { EmbeddedModelPicker } from "@/components/model-picker/embedded-model-picker";
import { providerName } from "@/lib/agent-chat/model-selection";
import { currentModelOptions, loadModelOptions, useModelSelection } from "@/lib/agent-chat/model-selection-store";
import { connectionsHref, modelSettingsHref } from "@/lib/agent-chat/model-settings";
import { getDefaultModel, getFreeUsage, listProviders, setDefaultModel } from "@/lib/api/providers";
import { allowedCompanies } from "@/lib/model-picker/rules";
import { currentModel, modelName } from "@/lib/providers/services";
import { PROVIDERS_TEXTS as TEXTS } from "@/lib/providers/texts";
import { VAULT_TEXTS } from "@/lib/vault/texts";
import styles from "./default-model-card.module.css";

interface Data {
  providers: ProviderDto[];
  chosen: DefaultModelDto;
  /** `null` quando não deu para ler: o cartão segue sem o saldo. */
  free: FreeUsageDto | null;
}

/**
 * O modelo padrão da pessoa, o que vale para a conversa e para o agente sem modelo próprio, e o saldo grátis. Fica no topo da tela
 * "Agentes". Se a leitura falhar, o cartão não aparece e o resto da tela segue.
 */
export function DefaultModelCard({ userId, onAnnounce }: {
  userId: string;
  /** O que o leitor de tela ouve; a tela tem um só lugar de avisos. */
  onAnnounce: (text: string) => void;
}) {
  const { options } = useModelSelection();
  const [data, setData] = useState<Data | null>(null);
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const change = useRef<HTMLButtonElement>(null);

  const load = useCallback(async () => {
    try {
      const [catalog, chosen, free] = await Promise.all([listProviders(), getDefaultModel(), getFreeUsage().catch(() => null)]);
      setData({ providers: catalog.providers, chosen, free });
    } catch {
      // Uma releitura que falha mantém o que já está na tela.
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(model: ModelSelection) {
    setSaving(true);
    setFailed(false);
    onAnnounce("");
    try {
      const chosen = await setDefaultModel(model);
      const providers = data?.providers ?? [];
      setData((current) => current && { ...current, chosen });
      const service = providers.find((entry) => entry.id === model.provider)?.name ?? providerName(options, model.provider);
      onAnnounce(TEXTS.modelSaved(modelName(model, providers, options?.companies ?? []), service));
      void loadModelOptions(true).catch(() => undefined);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  const free = data?.free ?? null;
  const pickable = options ? allowedCompanies(options.companies, "default").length > 0 : false;
  const card = (data ? currentModel(data.chosen, data.providers, free, options?.companies) : null)
    ?? (data && pickable ? { kind: "model" as const, name: TEXTS.noModel, note: TEXTS.noModelNote } : null);

  // A chave de um provedor que a pessoa acrescentou se salva em Conexões, e é lá que o aviso manda.
  const own = isCustomProviderId(data?.chosen.default?.provider ?? "");
  const button = pickable ? (
    <button ref={change} type="button" className={styles.change} aria-label={TEXTS.changeModel} aria-disabled={saving || undefined} onClick={() => { if (!saving) setPicking(true); }}>
      {saving ? TEXTS.saving : TEXTS.change}
    </button>
  ) : null;

  return (
    <>
      {card?.kind === "warning" ? (
        <section className={styles.card} data-warning aria-label={TEXTS.inUse}>
          <TriangleAlert aria-hidden />
          <span className={styles.texts}>
            <span className={styles.model}>{card.title}</span>
            <span className={styles.note}>{card.text}</span>
          </span>
          {button ?? (
            <Link href={own ? connectionsHref(userId) : modelSettingsHref(userId)} className={styles.change}>{own ? VAULT_TEXTS.connectionsPlace : TEXTS.title}</Link>
          )}
        </section>
      ) : card ? (
        <section className={styles.card} aria-label={TEXTS.inUse}>
          <span className={styles.texts}>
            <span className={styles.note}>{TEXTS.inUse}</span>
            <span className={styles.model}>{card.name}</span>
            <span className={styles.note}>{card.note}</span>
          </span>
          {button}
        </section>
      ) : null}
      {failed ? <p className={styles.error} role="alert">{TEXTS.modelFailed}</p> : null}
      {free?.status === "limited" && free.remaining > 0 ? <p className={styles.free}>{TEXTS.freeLeft(free.remaining, free.limit)}</p> : null}
      {picking ? (
        <EmbeddedModelPicker
          target={{ key: "default", kind: "default", name: TEXTS.inUse, icon: "conversation" }}
          value={data?.chosen.default ?? null}
          onClose={(result) => {
            setPicking(false);
            requestAnimationFrame(() => change.current?.focus());
            if (result?.model) return void save(result.model);
            if (!result && !currentModelOptions()) setFailed(true);
          }}
        />
      ) : null}
    </>
  );
}
