"use client";

import type { MachineRequestAction } from "@repo/contracts";
import { ChevronDown, Monitor, Trash2, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { BrandMark, companyMark } from "@/components/marks/brand-mark";
import { COMPUTER_MODEL_TEXTS as TEXTS } from "@/lib/machines/model-texts";
import { type ComputerGroup, type ComputerModel, computerNote, isCatalogGroup, narrowToQuery } from "@/lib/machines/models";
import type { WantedModel } from "@/lib/machines/use-computers";
import { rowBadges, type Service } from "@/lib/providers/services";
import { OllamaSearch, searchesOllama } from "./ollama-search";
import styles from "./providers-screen.module.css";

export interface ComputerModelsRowProps {
  /** A linha `computer-models` do catálogo: `service.computer` tem os computadores. */
  service: Service;
  open: boolean;
  /** O texto da busca; com ele a linha lista só os modelos que casam. */
  query: string;
  /** Os pedidos a caminho (`computador|modelo`): o botão deles espera. */
  sending: ReadonlySet<string>;
  /** A falha do último pedido da pessoa, por modelo. */
  errors: Readonly<Record<string, string>>;
  /** Há um computador ligado que roda modelos; sem ele a linha oferece a instalação. */
  online: boolean;
  /** Os computadores em que dá para baixar um modelo do Ollama. */
  targets: readonly ComputerGroup[];
  onToggle: () => void;
  onRequest: (model: ComputerModel, action: MachineRequestAction) => void;
  onInstall: () => void;
  onDownload: (machineId: string | null, model: WantedModel) => void;
}

/**
 * "Modelos no computador" (spec #524, ticket #532; ADR 0098): os sugeridos e os que cada computador tem, com o que cada um pede e em
 * que ponto está, os pedidos de baixar, parar e excluir, e a busca de outros no Ollama. O modelo pronto se escolhe no seletor da
 * conversa. Sem computador, a linha lista os sugeridos e "Baixar" instala o programa que os roda.
 */
export function ComputerModelsRow({ service, open, query, sending, errors, online, targets, onToggle, onRequest, onInstall, onDownload }: ComputerModelsRowProps) {
  const id = useId();
  const [ollama, setOllama] = useState("");
  const item = useRef<HTMLLIElement>(null);
  const computer = service.computer;

  // A linha que abre perto do pé sobe para não ficar atrás da busca.
  useEffect(() => {
    if (!open) return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    item.current?.scrollIntoView?.({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
  }, [open]);

  if (!computer) return null;
  const groups = query ? narrowToQuery(computer.groups, query) : computer.groups;

  return (
    <li ref={item} className={styles.service}>
      <button type="button" className={styles.serviceHead} data-service={service.id} aria-expanded={open} aria-controls={open ? id : undefined} onClick={onToggle}>
        <span className={styles.plate} data-connected={service.connected || undefined}>
          <svg className={styles.frame} viewBox="0 0 40 40" aria-hidden>
            <rect x=".5" y=".5" width="39" height="39" rx="9.5" />
          </svg>
          <Monitor className={styles.plateGlyph} aria-hidden />
        </span>
        <span className={styles.serviceTexts}>
          <span className={styles.name}>{service.name}</span>
          <span className={styles.badges}>
            {rowBadges(service).map((badge) => (
              <span key={badge.text} className={styles.badge}>
                {badge.icon === "computer" ? <Monitor aria-hidden /> : null}
                {badge.text}
              </span>
            ))}
          </span>
        </span>
        <ChevronDown className={styles.chevron} aria-hidden />
      </button>
      {open ? (
        <ul id={id} className={styles.ways}>
          <li className={styles.way}>
            <p className={styles.computerNote}>{computerNote(computer.groups, computer.machines)}</p>
            {online ? null : (
              <div className={styles.installOffer}>
                {computer.machines > 0 ? <span className={styles.computerNote}>{TEXTS.installOffer}</span> : null}
                <button type="button" className={styles.outline} data-install onClick={onInstall}>{TEXTS.install}</button>
              </div>
            )}
            {query ? null : <OllamaSearch query={ollama} onQuery={setOllama} targets={targets} sending={sending} errors={errors} onDownload={onDownload} />}
          </li>
          {(query || !searchesOllama(ollama) ? groups : []).map((group) => (
            <li key={group.machineId} className={styles.way} data-computer={group.machineId}>
              {isCatalogGroup(group) ? null : (
                <p className={styles.machineStatus} data-online={group.online || undefined}>
                  <span className={styles.machineDot} aria-hidden />
                  {TEXTS.machineHeading(group.machineName, group.status)}
                </p>
              )}
              <ul className={styles.models} aria-label={isCatalogGroup(group) ? TEXTS.catalogModels : TEXTS.machineModels(group.machineName)}>
                {group.models.map((model) => (
                  <ModelItem key={model.key} model={model} sending={sending.has(model.key)} error={errors[model.key]} onRequest={onRequest} />
                ))}
              </ul>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function ModelItem({ model, sending, error, onRequest }: {
  model: ComputerModel;
  sending: boolean;
  error: string | undefined;
  onRequest: ComputerModelsRowProps["onRequest"];
}) {
  const { action, discard } = model;
  return (
    <li className={styles.model} data-model={model.key} tabIndex={-1}>
      <span className={styles.modelPlate} data-ready={model.ready || undefined}>
        {model.percent === null ? null : (
          <svg className={styles.ring} viewBox="0 0 36 36" aria-hidden>
            <circle cx="18" cy="18" r="17" pathLength="100" strokeDasharray={`${model.percent} 100`} />
          </svg>
        )}
        <BrandMark mark={companyMark(model.companyId)} size={20} />
      </span>
      <span className={styles.modelTexts}>
        <span className={styles.name}>{model.name}</span>
        {model.description ? <span className={styles.modelDescription}>{model.description}</span> : null}
        <span className={styles.modelStatus}>{model.needs}</span>
        <span className={styles.modelState} aria-live={model.percent === null ? "polite" : "off"}>
          {model.status ? <span className={styles.modelFit}>{model.status}</span> : null}
          {model.pending ? <span className={styles.modelNote}>{model.pending}</span> : null}
          {model.failure ? <span className={styles.modelFailure} data-failure>{model.failure}</span> : null}
        </span>
        {error ? <span className={styles.error} role="alert">{error}</span> : null}
      </span>
      {action ? (
        action.kind === "download" ? (
          <button
            type="button"
            className={styles.outline}
            data-model-action={model.key}
            aria-label={action.label}
            aria-disabled={sending || undefined}
            onClick={() => { if (!sending) onRequest(model, "download"); }}
          >
            {action.text}
          </button>
        ) : (
          <button
            type="button"
            className={styles.clear}
            data-model-action={model.key}
            aria-label={action.label}
            aria-disabled={sending || undefined}
            onClick={() => { if (!sending) onRequest(model, "stop"); }}
          >
            <X aria-hidden />
          </button>
        )
      ) : null}
      {discard ? (
        <button
          type="button"
          className={styles.clear}
          data-model-discard={model.key}
          aria-label={discard.label}
          aria-disabled={sending || undefined}
          onClick={() => { if (!sending) onRequest(model, "delete"); }}
        >
          <Trash2 aria-hidden />
        </button>
      ) : null}
    </li>
  );
}
