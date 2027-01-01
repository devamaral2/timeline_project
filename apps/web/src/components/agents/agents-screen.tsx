"use client";

import { BackLink, DetailNav } from "@/components/detail/detail-parts";
import { AgentIcon, type AgentIconId } from "@/components/marks/agent-icon";
import { BrandMark, companyMark, ProviderMark } from "@/components/marks/brand-mark";
import { EmbeddedModelPicker } from "@/components/model-picker/embedded-model-picker";
import { currentModelOptions, useModelSelection } from "@/lib/agent-chat/model-selection-store";
import {
  loadPersonAgents, ROUTER_TARGET, saveTargetModel, targetModel, usePersonAgentsState,
} from "@/lib/model-picker/person-agents-store";
import { PICKER_TEXTS } from "@/lib/model-picker/texts";
import { agentPickerKind, type ModelSummary, modelSummary } from "@/lib/person-agents/form";
import { AGENT_TEXTS as TEXTS } from "@/lib/person-agents/texts";
import { useReadOnly } from "@/lib/session/read-only-store";
import type { PersonAgentDto } from "@repo/contracts";
import { Lock, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { AgentForm } from "./agent-form";
import { DefaultModelCard } from "./default-model-card";
import styles from "./agents-screen.module.css";

/** A linha que acabou de ser criada ou salva: ela chega, redesenha o ícone e recebe o foco. */
interface Arrival {
  key: string;
  turn: number;
}

/**
 * "Agentes" (spec #509): o Roteador no topo, ligado a quem recebe os pedidos, quem trabalha por trás e "Criar agente". O
 * Roteador abre o seletor, que vale na hora; os demais abrem a ficha.
 */
export function AgentsScreen({ userId }: { userId: string }) {
  const readOnly = useReadOnly();
  const { data, failed, unsaved } = usePersonAgentsState();
  const { options, load } = useModelSelection();
  const [editing, setEditing] = useState<{ agent: PersonAgentDto | null } | null>(null);
  const [pickingRouter, setPickingRouter] = useState(false);
  const [modelsOff, setModelsOff] = useState(false);
  const [notice, setNotice] = useState("");
  const [arrival, setArrival] = useState<Arrival | null>(null);
  const [focusRow, setFocusRow] = useState<string | null>(null);

  useEffect(() => {
    if (readOnly) return;
    void loadPersonAgents();
    void load();
  }, [readOnly, load]);

  useEffect(() => {
    if (!focusRow) return;
    const row = document.querySelector<HTMLElement>(`[data-agent="${CSS.escape(focusRow)}"]`);
    if (!row) return;
    setFocusRow(null);
    row.focus({ preventScroll: true });
    const { top, bottom } = row.getBoundingClientRect();
    // O pé da tela é do botão "Criar agente".
    if (top < 0 || bottom > window.innerHeight - 96) row.scrollIntoView?.({ block: "center" });
  }, [focusRow]);

  // Quem chega pelas Configurações continua pelo teclado a partir do voltar.
  const page = useRef<HTMLElement>(null);
  useEffect(() => {
    page.current?.querySelector<HTMLElement>("nav a")?.focus({ preventScroll: true });
  }, []);

  const companies = options?.companies ?? [];

  function row(entry: { key: string; name: string; when: string; icon: AgentIconId; model: ModelSummary; action: string; onOpen: () => void; root?: boolean }) {
    const { logo } = entry.model;
    const arrived = arrival?.key === entry.key ? arrival.turn % 2 : undefined;
    return (
      <button
        type="button"
        className={styles.row}
        data-agent={entry.key}
        data-arrived={arrived}
        aria-label={TEXTS.rowLabel(entry.name, entry.when, entry.model.name, entry.action)}
        onClick={() => {
          setNotice("");
          entry.onOpen();
        }}
      >
        <span className={styles.plate} data-root={entry.root || undefined}>
          <AgentIcon icon={entry.icon} size={22} />
        </span>
        <span className={styles.texts}>
          <span className={styles.head}>
            <span className={styles.who}>
              <span className={styles.name}>{entry.name}</span>
              {entry.root ? <Lock className={styles.lock} aria-hidden /> : null}
            </span>
            <span className={styles.model}>
              {logo?.company ? <BrandMark mark={companyMark(logo.company)} size={16} /> : logo ? <ProviderMark provider={logo.provider} size={16} /> : null}
              <span>{entry.model.name}</span>
            </span>
          </span>
          <span className={styles.when}>{entry.when}</span>
        </span>
      </button>
    );
  }

  const agentRow = (agent: PersonAgentDto) => row({
    key: agent.id, name: agent.name, when: agent.when, icon: agent.icon, action: TEXTS.edit,
    model: modelSummary(agentPickerKind(agent.kind), agent.model, companies),
    onOpen: () => setEditing({ agent }),
  });

  const receivers = data?.agents.filter((agent) => agent.kind === "receiver") ?? [];
  const behind = data?.agents.filter((agent) => agent.kind !== "receiver") ?? [];
  const routerError = unsaved.has(ROUTER_TARGET) ? PICKER_TEXTS.saveFailed : modelsOff ? TEXTS.modelsUnavailable : null;

  function arrive(key: string) {
    setArrival((current) => ({ key, turn: (current?.turn ?? 0) + 1 }));
    setFocusRow(key);
  }

  return (
    <main ref={page} id="conteudo" className={styles.page} data-detail>
      <div className={styles.content}>
        <DetailNav label="Navegação dos agentes" back={<BackLink href={`/${userId}`} label={TEXTS.back} />} title={TEXTS.section} />
        <header className={styles.header}>
          <h1 className={styles.title}>{TEXTS.title}</h1>
          <p className={styles.intro}>{TEXTS.intro}</p>
        </header>
        <p role="status" className={styles.srOnly}>{notice}</p>

        {readOnly ? (
          <p className={styles.message}>{TEXTS.visitor}</p>
        ) : !data ? (
          failed ? (
            <>
              <p className={styles.message} role="alert">{TEXTS.loadFailed}</p>
              <button type="button" className={styles.retry} onClick={() => void loadPersonAgents()}>{TEXTS.retry}</button>
            </>
          ) : (
            <p className={styles.message}>{TEXTS.loading}</p>
          )
        ) : (
          <>
            <DefaultModelCard userId={userId} onAnnounce={setNotice} />
            <div className={styles.router} data-linked={receivers.length > 0 || undefined}>
              {row({
                key: ROUTER_TARGET, name: PICKER_TEXTS.router, when: PICKER_TEXTS.routerWhen, icon: "router", root: true,
                model: modelSummary("router", data.router.model, companies), action: TEXTS.changeRowModel,
                onOpen: () => {
                  setModelsOff(false);
                  setPickingRouter(true);
                },
              })}
            </div>
            {routerError ? <p className={styles.error} role="alert">{routerError}</p> : null}
            {receivers.length > 0 ? (
              <ul className={styles.tree} aria-label={TEXTS.receiving}>
                {receivers.map((agent) => <li key={agent.id} className={styles.branch}>{agentRow(agent)}</li>)}
              </ul>
            ) : (
              <p className={styles.none}>{TEXTS.noReceivers}</p>
            )}
            {behind.length > 0 ? (
              <section className={styles.behind} aria-labelledby="agents-behind">
                <h2 id="agents-behind" className={styles.behindTitle}>{TEXTS.behind}</h2>
                <ul className={styles.list}>
                  {behind.map((agent) => <li key={agent.id}>{agentRow(agent)}</li>)}
                </ul>
              </section>
            ) : null}
          </>
        )}
      </div>

      {data && !readOnly ? (
        <div className={styles.footer}>
          <button
            type="button"
            className={styles.create}
            onClick={() => {
              setNotice("");
              setEditing({ agent: null });
            }}
          >
            <Plus aria-hidden />
            {TEXTS.create}
          </button>
        </div>
      ) : null}

      {editing && data ? (
        <AgentForm
          agent={editing.agent}
          data={data}
          onClose={() => setEditing(null)}
          onSaved={(agent, created) => {
            setEditing(null);
            setNotice((created ? TEXTS.created : TEXTS.saved)(agent.name));
            arrive(agent.id);
          }}
          onRemoved={(agent) => {
            setEditing(null);
            setNotice(TEXTS.removed(agent.name));
            setFocusRow(ROUTER_TARGET);
          }}
        />
      ) : null}
      {pickingRouter && data ? (
        <EmbeddedModelPicker
          target={{ key: ROUTER_TARGET, kind: "router", name: PICKER_TEXTS.router, icon: "router" }}
          value={targetModel(data, ROUTER_TARGET)}
          privateProviders={data.router.providers}
          onClose={(result) => {
            setPickingRouter(false);
            if (result) saveTargetModel(ROUTER_TARGET, result.model);
            else if (!currentModelOptions()) setModelsOff(true);
          }}
        />
      ) : null}
    </main>
  );
}
