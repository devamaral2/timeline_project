import { AgentIcon, type AgentIconId } from "@/components/marks/agent-icon";
import { BrandMark, companyMark } from "@/components/marks/brand-mark";
import { PICKER_TEXTS as TEXTS } from "@/lib/model-picker/texts";
import { Check, Link2, Pencil, Plus } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef } from "react";
import styles from "./agent-menu.module.css";

/** Um alvo do menu: a Conversa, o Roteador ou um agente, com o modelo que ele usa. */
export interface AgentMenuItem {
  key: string;
  name: string;
  when: string;
  icon: AgentIconId;
  /** A empresa do modelo próprio, para o logo; ausente sem modelo próprio. */
  company?: string | undefined;
  modelName: string;
}

export interface AgentMenuProps {
  /** Os grupos, separados por um traço: Conversa; Roteador e quem recebe pedidos; quem trabalha por trás. */
  groups: readonly (readonly AgentMenuItem[])[];
  status: "loading" | "failed" | "ready";
  onRetry: () => void;
  /** O pé do menu: criar um agente e, no agente atual, editar. */
  onCreate: () => void;
  edit?: { name: string; onEdit: () => void } | undefined;
}

export function AgentMenu({ groups, status, onRetry, onCreate, edit, current, onPick, onClose }: AgentMenuProps & {
  current: string;
  onPick: (key: string) => void;
  onClose: () => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const items = () => [...(menuRef.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];

  // biome-ignore lint/correctness/useExhaustiveDependencies: o foco vai ao item atual só na abertura.
  useEffect(() => {
    const item = menuRef.current?.querySelector<HTMLElement>('[aria-checked="true"]') ?? items()[0];
    item?.focus({ preventScroll: true });
    item?.scrollIntoView?.({ block: "nearest" });
  }, []);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    all[(next + all.length) % all.length]?.focus();
  }

  return (
    <>
      <button type="button" className={styles.veil} aria-label={TEXTS.closeMenu} tabIndex={-1} onClick={onClose} />
      <div ref={menuRef} role="menu" aria-label={TEXTS.menu} className={styles.menu} onKeyDown={onKeyDown}>
        <div role="none" className={styles.items}>
          {groups.filter((group) => group.length > 0).map((group) => (
            // biome-ignore lint/a11y/useSemanticElements: grupo de itens de menu, não um formulário.
            <div key={group[0]?.key} role="group" className={styles.group}>
              {group.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  role="menuitemradio"
                  className={styles.item}
                  aria-checked={item.key === current}
                  aria-label={`${item.name}: ${item.when}. ${item.modelName}`}
                  tabIndex={-1}
                  onClick={() => onPick(item.key)}
                >
                  <AgentIcon icon={item.icon} />
                  <span className={styles.texts}>
                    <span className={styles.name}>{item.name}</span>
                    <span className={styles.when}>{item.when}</span>
                  </span>
                  {item.key === current ? <Check className={styles.check} aria-hidden /> : null}
                  {item.company ? <BrandMark mark={companyMark(item.company)} size={20} /> : <Link2 className={styles.link} aria-hidden />}
                </button>
              ))}
            </div>
          ))}
          {status === "loading" ? <p className={styles.status} role="status">{TEXTS.agentsLoading}</p> : null}
          {status === "failed" ? (
            <>
              <p className={styles.status} role="alert">{TEXTS.agentsFailed}</p>
              <button type="button" role="menuitem" className={styles.item} tabIndex={-1} onClick={onRetry}>{TEXTS.retry}</button>
            </>
          ) : null}
        </div>
        {status === "ready" ? (
          <div role="none" className={styles.footer}>
            <button type="button" role="menuitem" className={styles.action} tabIndex={-1} onClick={onCreate}>
              <Plus aria-hidden />
              <span>{TEXTS.createAgent}</span>
            </button>
            {edit ? (
              <button type="button" role="menuitem" className={styles.action} tabIndex={-1} onClick={edit.onEdit}>
                <Pencil aria-hidden />
                <span>{TEXTS.editAgent(edit.name)}</span>
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </>
  );
}
