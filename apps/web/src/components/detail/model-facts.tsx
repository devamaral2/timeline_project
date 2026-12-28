"use client";

import type { ModelProvider } from "@repo/contracts";
import { useEffect } from "react";
import { BrandMark, providerMark } from "@/components/marks/brand-mark";
import { modelName, providerName } from "@/lib/agent-chat/model-selection";
import { loadModelOptions, useModelSelection } from "@/lib/agent-chat/model-selection-store";
import { useReadOnly } from "@/lib/session/read-only-store";
import { DetailFact } from "./detail-parts";
import styles from "./model-facts.module.css";

interface ModelFactsProps {
  provider: ModelProvider;
  /** O id do modelo no provedor; ausente quando não se sabe qual foi, e a linha "Modelo" some. */
  model?: string;
}

/** O nome de cada provedor mais comum; sem ele aqui, o da lista do servidor. */
const PROVIDER_NAMES: Partial<Record<string, string>> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  openrouter: "OpenRouter",
  claude_code: "Claude (local)",
};

/** As linhas "Provedor" e "Modelo" de quem escreveu um artefato. */
export function ModelFacts({ provider, model }: ModelFactsProps) {
  // Quem lê a lista é a linha "Modelo".
  const { options } = useModelSelection();
  return (
    <>
      <DetailFact label="Provedor">
        <span className={styles.provider}>
          <BrandMark mark={providerMark(provider)} />
          {PROVIDER_NAMES[provider] ?? providerName(options, provider)}
        </span>
      </DetailFact>
      {model ? <DetailFact label="Modelo"><ModelName provider={provider} model={model} /></DetailFact> : null}
    </>
  );
}

/** O nome curto do modelo, como no seletor ("Opus 5.5"); sem ele na lista do servidor, o próprio id. */
export function ModelName({ provider, model }: { provider: ModelProvider; model: string }) {
  const { options } = useModelSelection();
  // Sem o modo modelo (ou sem rede) fica o id. A lista é rota fechada para quem visita pelo link da agenda.
  const readOnly = useReadOnly();
  useEffect(() => {
    if (!readOnly) loadModelOptions().catch(() => undefined);
  }, [readOnly]);
  return <span className={styles.model}>{modelName(options, { provider, model })}</span>;
}
