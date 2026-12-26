"use client";

import { ChevronDown, Monitor, X } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { BrandMark, companyMark } from "@/components/marks/brand-mark";
import { COMPUTER_MODEL_TEXTS as TEXTS } from "@/lib/machines/model-texts";
import { type ComputerModel, computerNote, isCatalogGroup, narrowToQuery } from "@/lib/machines/models";
import { rowBadges, type Service } from "@/lib/providers/services";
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
  onToggle: () => void;
  onRequest: (model: ComputerModel, action: "download" | "stop") => void;
}

/**
 * "Modelos no computador" (spec #524, ticket #532): o que cada computador tem, o estado de cada modelo e os pedidos de baixar e
 * parar. O modelo pronto se escolhe no seletor da conversa. Sem computador, a linha lista o catálogo.
 */
export function ComputerModelsRow({ service, open, query, sending, errors, onToggle, onRequest }: ComputerModelsRowProps) {
  const id = useId();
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
          </li>
          {groups.map((group) => (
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
  const { action } = model;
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
        <span className={styles.modelState} aria-live={model.percent === null ? "polite" : "off"}>
          <span className={styles.modelStatus}>{model.status}</span>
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
    </li>
  );
}
